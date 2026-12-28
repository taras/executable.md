# Executable MDX: Decision Log

Decisions made during implementation, including learnings discovered along the way.

## Finding the current rule

This log records decisions in their historical context. For the current
implementation contract, start at [the architecture reading map](../architecture.md#reading-this-architecture).
The [vision](markdown-agents-vision.md) is non-normative; language interfaces and
conformance belong to [the language specification](executable-mdx-spec.md).

| Topic | Decision and current owner |
| --- | --- |
| Mixed durable expansion and intentionally non-durable Operations | [DEC-015](#dec-015-generated-continuation--root-basis-membership-and-an-operation-evaluator) partially supersedes [DEC-001](#dec-001-workflowt-vs-operationt--the-type-boundary) and [DEC-002](#dec-002-expansion-generators-are-workflows); [DEC-034](../packages/durable-streams/specs/DECISIONS.md#dec-034-ephemeral--explicit-escape-hatch-for-non-durable-operations-in-workflows) still governs genuinely non-durable work. Current [generated admission](../architecture.md#agent-permissions-and-generated-xmd) preserves both rules. |
| Plan information-request delivery | [DEC-017](#dec-017-plan-information-requests--delivery-history) records sequencing; [Plan architecture](../architecture.md#plan-information-requests) and [the Plan interface](plan-command-spec.md) own current behavior. |
| Main health and verification ownership | [DEC-013](#dec-013-a-red-main-is-reported-as-an-issue-and-gates-pull-requests-no-merge-queue), [DEC-014](#dec-014-composability-proves-ownership-not-correctness-a-second-time), and [contribution verification](../AGENTS.md#verification). |
| Withdrawn terminal-grid surface | [DEC-016](#dec-016-withdraw-the-unimplemented-terminal-grid-surface); [installed structural syntax](../architecture.md#the-installed-structural-syntax-boundary) remains the extension boundary. |
| Host-installed Codex CLI for the carried adapter | [Decision record 004](decisions/004-host-installed-codex-cli.md); [ACP Availability](acp-client-spec.md#availability), [Adapter snapshots](acp-client-spec.md#adapter-snapshots) and [the maintained Codex adapter](release-process-spec.md#maintained-codex-adapter) own current behavior. |
| Session continuation across agent CLI releases | [Decision record 005](decisions/005-current-executable-session-continuation.md); [ACP client sessions](acp-client-spec.md#sessions-ownership-routes-and-attachment) and [native launch executable binding](native-agent-session-launch-spec.md#executable-build-binding) own current behavior. |
| REPL checkout concurrency | [DEC-018](#dec-018-repl-entries-take-no-shared-git-directory-lock); [the REPL specification](repl-spec.md#the-repositories-and-worktrees-an-entry-selected) owns current behavior. |
| Structural indentation and standalone lines | [Decision record 006](decisions/006-structural-indentation.md); [the language specification](executable-mdx-spec.md#structural-indentation-and-standalone-lines) owns current behavior. |
| Workspace Search file disclosure | [DEC-020](#dec-020-match-authorized-project-files-before-disclosure) records the timing tradeoff. The [REPL specification](repl-spec.md#workspace-search) owns the order. |
| GitHub repository search in the REPL | [DEC-021](#dec-021-use-the-repl-github-read-policy-for-repository-search) records the change to REPL search admission. |
| Ambient Git repository in the REPL | [DEC-023](#dec-023-a-repl-git-element-acts-on-the-checkout-its-directory-is-in); [the REPL specification](repl-spec.md#the-repository-a-directory-is-in) owns current behavior. |
| Transcript Round dividers and where Clear lands | [DEC-024](#dec-024-transcript-clear-lands-at-the-saved-unfiltered-position-from-its-first-frame); [the REPL specification](repl-spec.md#sessions-two-owners-and-which-conversation-you-are-reading) owns current behavior. |
| Settled instruction outcome colours | [DEC-025](#dec-025-a-settled-entrys-instruction-outcomes-travel-in-its-root-document-result); [the REPL specification](repl-spec.md#what-a-settled-entry-recorded-about-its-instructions) owns current behavior. |
| A directory as a Plugin | [DEC-026](#dec-026-a-local-directory-can-be-selected-as-a-plugin); [the language specification](executable-mdx-spec.md#plugins) owns current behavior. |
| Stable Git names | [DEC-027](#dec-027-git-names-that-operators-and-records-hold-do-not-change) lists the names and who holds them. |
| Linked checkouts at a caller's own path | [DEC-028](#dec-028-a-retaining-host-can-create-a-linked-checkout-at-its-own-path); [the Git specification](git-spec.md#10-package-boundaries) owns the contract. |
| Repository identity read from a checkout | [DEC-029](#dec-029-a-retaining-host-can-read-what-a-repository-says-it-is); [the Git specification](git-spec.md#10-package-boundaries) owns the contract. |
| Project reads under a host's own policy | [DEC-030](#dec-030-a-retaining-host-can-install-project-reads-under-its-own-policy); [the Git specification](git-spec.md#10-package-boundaries) owns the contract. |
| Pull-request reads, search and check logs retained by a run | [DEC-031](#dec-031-one-installer-gives-a-retaining-host-its-github-reads); [the Git specification](git-spec.md#10-package-boundaries) owns the contract. |
| Bun installs in the native rows | [DEC-032](#dec-032-the-native-bun-rows-validate-the-lock-before-a-frozen-install); [the release process specification](release-process-spec.md#the-native-dependency-phase) owns current behavior. |
| Claude preparation without Node or npm | [DEC-033](#dec-033-bun-prepares-the-claude-snapshot-from-a-lock-it-derives); [the release process specification](release-process-spec.md#preparing-it-with-bun) owns current behavior. |
| Claude's dependencies carried and verified | [DEC-041](#dec-041-claudes-dependencies-are-carried-and-checked-against-what-is-carried); [the ACP client specification](acp-client-spec.md#adapter-snapshots) and [the release process specification](release-process-spec.md#11-prepared-claude-adapter) own current behavior. |
| Codex's adapter run by the standalone Bun executable | [DEC-042](#dec-042-the-standalone-bun-executable-runs-codexs-adapter-itself); [the ACP client specification](acp-client-spec.md#adapter-snapshots) owns current behavior. |
| Claude's adapter compiled with recorded changes under its archive's digest | [DEC-043](#dec-043-claudes-compiled-adapter-keeps-its-archives-identity); [the ACP client specification](acp-client-spec.md#adapter-snapshots) and [the release process specification](release-process-spec.md#the-standalone-bun-build) own current behavior. |
| Terminal runtime preparation with Bun | [DEC-034](#dec-034-bun-prepares-the-terminal-runtime-with-the-encoder-deno-uses); [the release process specification](release-process-spec.md#preparing-the-terminal-runtime-with-bun) owns current behavior. |
| Markdown preparation with Bun, and where it is proved | [DEC-036](#dec-036-two-native-rows-rebuild-the-markdown-module-and-the-others-verify-it); [the release process specification](release-process-spec.md#preparing-the-markdown-module-with-bun) owns current behavior. |
| Browser client bundling with Bun | [DEC-037](#dec-037-bun-builds-the-browser-client-with-a-build-local-tree-shaking-annotation) (superseded by [DEC-040](#dec-040-remove-webform-and-json-form-generation-retain-caller-supplied-browser-pages-in-executablemdweb), which removes the browser client bundle). |
| Separate Bun checkout preparation and offline builds | [DEC-039](#dec-039-separate-bun-checkouts-prepare-fresh-verify-transfers-and-build-xmd-offline); [the release process specification](release-process-spec.md#preparing-a-separate-bun-checkout-and-building-offline) owns current behavior. |
| Narrowing `@executablemd/web` to caller-supplied browser pages | [DEC-040](#dec-040-remove-webform-and-json-form-generation-retain-caller-supplied-browser-pages-in-executablemdweb); [the web page specification](web-form-spec.md) owns current behavior. |

---

## DEC-001: `Workflow<T>` vs `Operation<T>` — the type boundary

**Status:** Decided  
**Date:** 2026-03-08

**Current scope:** [DEC-015](#dec-015-generated-continuation--root-basis-membership-and-an-operation-evaluator)
partially supersedes this decision for generated mixed expansion that yields
durable effects. The historical examples below remain as recorded; `ephemeral()`
is still the explicit adapter for genuinely non-durable Operations under
[DEC-034](../packages/durable-streams/specs/DECISIONS.md#dec-034-ephemeral--explicit-escape-hatch-for-non-durable-operations-in-workflows).

### Context

`@effectionx/durable-streams` defines:
```typescript
type Workflow<T> = Generator<DurableEffect<unknown>, T, unknown>;
```

This is structurally incompatible with Effection's `Operation<T>`:
```typescript
type Operation<T> = Generator<Effect<unknown>, T, unknown>;
```

A `Workflow<T>` can only `yield` `DurableEffect` values (which get journaled).
An `Operation<T>` can only `yield` `Effect` values (Effection infrastructure).

These two generator yield types don't overlap — you can't mix them freely.

### Problem discovered

When writing `durableImportComponent`, the inner function passed to
`createDurableOperation<T>(desc, execute)` must be `() => Operation<T>` — it
runs inside Effection's structured concurrency and yields `Effect` values
(e.g., `yield* runtime.readTextFile(path)`).

But the outer function (`durableImportComponent` itself) must be a
`Workflow<T>` because it `yield`s the `DurableEffect` returned by
`createDurableOperation`.

The expansion engine generators (`expandSegments`, `expandComponent`) are
neither pure `Workflow` nor pure `Operation` — they `yield*` into both
worlds (durable effects from import/exec, and non-journaled runtime work).

### Decision

Use `ephemeral()` from `@effectionx/durable-streams` to bridge the gap.
`ephemeral(op)` wraps an `Operation<T>` so it can be called inside a
`Workflow<T>` — the operation runs but produces no journal entries. It's
the explicit escape hatch for non-durable work inside a durable workflow.

**Pattern:**
```typescript
function* myWorkflow(): Workflow<string> {
  // This yields a DurableEffect — gets journaled
  const data = yield* durableCall("fetch", () => fetchData());
  
  // This is an Operation — use ephemeral to bridge
  const parsed = yield* ephemeral(parseData(data));
  
  return parsed;
}
```

**For `createDurableOperation`:**
The `execute` parameter is `() => Operation<T>` — inside it, you use
normal Effection operations (`yield* runtime.readTextFile()`). The
`createDurableOperation` call itself produces a `DurableEffect<T>` which
is yielded in the `Workflow` context.

### Lesson learned

This distinction should have been understood before starting implementation.
The type system enforces a clear boundary between "journaled effects" and
"infrastructure operations" — this is a feature, not a bug. It prevents
accidentally mixing durable and non-durable yields.

---

## DEC-002: Expansion generators are Workflows

**Status:** Decided  
**Date:** 2026-03-08

**Current scope:** [DEC-015](#dec-015-generated-continuation--root-basis-membership-and-an-operation-evaluator)
partially supersedes this decision for generated mixed expansion that yields
durable effects. The historical examples below remain as recorded; `ephemeral()`
is still the explicit adapter for genuinely non-durable Operations under
[DEC-034](../packages/durable-streams/specs/DECISIONS.md#dec-034-ephemeral--explicit-escape-hatch-for-non-durable-operations-in-workflows).

### Context

`expandSegments` and `expandComponent` need to yield durable effects
(via `durableImportComponent`, exec modifier chain) and also perform
non-journaled work (interpolation, validation, parsing).

### Decision

The expansion generators are typed as `Workflow<T>` since they yield
`DurableEffect` values. Non-journaled work (interpolation, validation)
is done as plain function calls — no `yield` needed since they're
synchronous and deterministic.

For any async/Operation work needed inside expansion (e.g., if we ever
need to call runtime APIs directly), use `ephemeral()`.

---

## DEC-003: Modifier middleware return type

**Status:** Decided (updated by DEC-006)  
**Date:** 2026-03-08

### Context

Modifier middleware compose into chains. Terminal handlers (`exec`)
yield `DurableEffect` values (via `createDurableOperation`). Wrapping
handlers (`silent`) call `next()` which runs the inner chain.

### Decision

Each modifier is a `ModifierFactory` that returns a
`Middleware<[], CodeBlockWorkflow>`. The `CodeBlockWorkflow` type is
`Workflow<CodeBlockResult>` — a generator that yields `DurableEffect`
values and returns a `CodeBlockResult`.

```typescript
type CodeBlockWorkflow = Workflow<CodeBlockResult>;
type ModifierMiddleware = Middleware<[], CodeBlockWorkflow>;
type ModifierFactory = (params: string | undefined) => ModifierMiddleware;
```

See DEC-006 for the full rationale behind this signature change.

---

## DEC-004: Resolver uses Operation inside createDurableOperation

**Status:** Decided  
**Date:** 2026-03-08

### Context

Component resolution needs filesystem access (`runtime.stat()`).
The spec says resolution runs inside `durableImportComponent`'s
`createDurableOperation` body, so resolve and read form a single journaled
operation.

### Decision

The resolver function returns `Operation<ResolveResult>` (not `Workflow`),
because it runs inside the `execute` body of `createDurableOperation`
where only `Operation` yields are valid.

The `durableImportComponent` function is a `Workflow` — it yields the
`DurableEffect` from `createDurableOperation`.

```
Workflow context:          durableImportComponent
  yields DurableEffect:      createDurableOperation(desc, execute)
    Operation context:         execute() — resolver, readTextFile
      yields Effect:             runtime.stat(), runtime.readTextFile(), etc.
```

---

## DEC-005: Preview package isolation

**Status:** Decided  
**Date:** 2026-03-08

### Context

`@effectionx/durable-streams` is maintained in this repository as an
experimental implementation detail. Its API may change.

### Decision

Keep stream protocol integration in the execution boundary
(`src/execute.ts`, `src/eval-handler.ts`, and terminal effect handlers).
All other modules (scanner, frontmatter, expand, interpolate, validate,
render) have zero dependency on the stream package.

The expansion engine reaches import and modifier execution through the
contextual Component Api (DEC-012) — it doesn't know about durable
effects. The document's providers, installed by `execute.ts`, are
the only place expansion meets the stream protocol.

---

## DEC-006: Modifier middleware alignment with Effection v4.1

**Status:** Decided  
**Date:** 2026-03-09

### Context

The original `ModifierHandler` type was:

```typescript
type ModifierHandler = (
  context: CodeBlockContext,
  params: string | undefined,
  next: () => Workflow<CodeBlockResult>,
) => Workflow<CodeBlockResult>;
```

This had two problems:

1. **`context` was a handler parameter.** Effection has a first-class
   `Context` system for scope-inherited values. Passing the code block
   context as a function argument bypassed this — every handler received
   data it might not need, and the signature didn't match Effection's
   middleware shape.

2. **The signature didn't match `Middleware<TArgs, TReturn>`.** Effection
   v4.1's Api system uses `(args: TArgs, next: (...args: TArgs) => TReturn) => TReturn`.
   Our three-argument `(context, params, next)` was a custom shape that
   couldn't be composed with the same `combine()` primitive.

### Decision

Three changes:

**1. Reusable middleware primitive (`@effectionx/middleware`):**

```typescript
type Middleware<TArgs extends unknown[], TReturn> = (
  args: TArgs,
  next: (...args: TArgs) => TReturn,
) => TReturn;
```

Plus a `combine()` function matching Effection's `api-internal.ts`.
This is decoupled from modifier-specific types and reusable for any
future middleware scenario. Originally implemented as `src/middleware.ts`,
this was extracted to the `@effectionx/middleware` shared package.

**2. Factory pattern for modifier registration:**

```typescript
type ModifierMiddleware = Middleware<[], CodeBlockWorkflow>;
type ModifierFactory = (params: string | undefined) => ModifierMiddleware;
```

Each registered modifier is a factory. When the chain is composed,
the factory is called with the parsed params from the info string
(e.g., `"brief"` from `sample=brief`). The returned middleware
conforms to `Middleware<[], ...>` — no arguments flow through `next`,
params are captured in the factory closure.

**3. Contextual delivery of code block metadata:**

The block's `CodeBlockContext` is delivered through the Component Api
(DEC-012): `composeModifierChain` installs a scope-local `codeBlock()`
provider for the duration of the chain, and handlers that need the
code block info (language, content, componentName) call `useCodeBlock()`
instead of receiving it as a parameter. The `ephemeral()` bridge makes
this work inside durable workflow generators (see DEC-001).

### Why a scope-local provider instead of `Context.set()`

A provider installed inside the chain's own scope is removed when that
scope exits. This is the correct primitive because:

- Each code block gets its own context for the duration of its chain
- No context leaks between code blocks
- The chain runs inside `ephemeral()` which bridges the Operation
  world (where Context lives) with the Workflow world (where durable
  effects are yielded)

### Lesson learned

When building middleware systems, start from the target middleware type
(`Middleware<TArgs, TReturn>`) and derive the domain-specific types
from it — not the other way around. The original design started from
the domain (what does a modifier handler need?) and ended up with a
custom shape that didn't compose with the rest of the framework.

---

## DEC-007: Provider readiness uses `fetch().expect()`

**Status:** Decided  
**Date:** 2026-03-10

### Context

The provider component pattern (spec §6.7) uses `when()` from
`@effectionx/converge` to poll a daemon's readiness endpoint. The
original readiness check was:

```typescript
yield* when(function* () {
  const response = yield* fetch(baseUrl + '/health');
  if (!response.ok) throw new Error('Not ready: ' + response.status);
}, { timeout: 5000, interval: 50 });
```

`@effectionx/fetch` provides a `.expect()` method that throws
`HttpError` on non-2xx responses, making the manual `response.ok`
check redundant.

### Decision

Use `fetch(url).expect()` inside `when()` for readiness polling:

```typescript
yield* when(function* () {
  yield* fetch(baseUrl + '/health').expect();
}, { timeout: 5000, interval: 50 });
```

**Why this works:**

1. `.expect()` throws `HttpError` on non-2xx status codes
2. Network-level errors (connection refused before daemon is listening)
   throw natively from the underlying `globalThis.fetch`
3. `when()` in non-always mode catches any thrown error and retries at
   the configured interval until the assertion passes or timeout expires
4. `.expect()` returns a fresh `FetchOperation` per iteration — no
   leftover state or dangling resources between retries

**Convention:** All provider readiness checks should use
`fetch().expect()` rather than manual `response.ok` checks. This
keeps the pattern concise (one line instead of three) while preserving
identical behavior.

---

## DEC-008: `output()` is a synchronous function, not `yield*`

**Status:** Decided  
**Date:** 2026-03-11

### Context

Eval blocks needed a way to produce rendered output (for the Sample
component pattern). Two approaches were considered:

1. `yield* output("text")` — an Effection operation
2. `output("text")` — a plain function call

### Decision

`output()` is a plain synchronous function. It mutates a block-local
`outputRef` object. The output text is journaled alongside exports as
`__output` in the eval operation result.

**Why plain function:** Output is a synchronous side effect (setting a
string value), not an async operation. Making it a generator would
require the block to be in generator mode just to set output, which is
unnecessarily restrictive. A plain function keeps the API simple.

**Why `__output` in exports:** Avoids a separate journal entry type for
output text. `__output` is extracted before merging into `env.values` to
prevent namespace pollution.

---

## DEC-009: `renderChildren`/`render` are closures, not an Api

**Status:** Decided  
**Date:** 2026-03-11

### Context

Components needed a way to capture their children's rendered output
(for the Sample component). Two patterns were considered:

1. A Render Api with middleware installation
2. Closure functions injected into `env.values`

### Decision

Closures injected into `env.values` at component expansion time. They
capture the expansion context (meta, props, hide set, eval scope) and
install the caller's binding environment and eval scope as scope-local
Component providers (DEC-012) around their `expandSegments` calls.

**Why closures, not an Api:** A Render Api would require middleware
installation per component and add a new Api type to the system.
Closures are simpler — they're injected once during `expandComponent`
and naturally capture all needed context. They're non-serializable,
so `serializeExports` silently omits them from the journal.

**Why provider installation inside the closure:** The closures may be
called from inside `evalScope.eval()`, where the ambient scope differs
from the expansion scope. Installing the providers at call time ensures
the correct environment and eval scope are visible regardless of the
calling task.

---

## DEC-011: Sample component props use empty-string defaults

**Status:** Decided
**Date:** 2026-03-11

### Context

The Sample component has three optional props: `prompt`, `model`,
`params` — declared in the props schema but absent from its `required`
array. The component keeps a complete, predictable validated props object
for its body and routing semantics.

### Decision

All three props declare `default: ""` in the props schema. The eval block
converts empty strings to `undefined` for routing semantics:
`model || undefined`, `params || undefined`.

**Why empty string, not undefined:** an optional property with no
`default` never adds the key to validated props. Empty string is a
legitimate default that ensures the key exists. The `|| undefined`
conversion preserves the distinction between "not provided" and "empty"
for provider routing (providers check `context.model !== undefined`).

---

## DEC-012: Component Api replaces dependency threading and raw operational contexts

**Status:** Decided

### Context

Expansion originally received its dependencies through an
`ExpansionContext` object (`importComponent`, `runModifierChain`)
threaded as a parameter into every recursive expansion call, while the
remaining operational state traveled through raw Effection context keys
(`EvalEnvCtx`, `EvalScopeCtx`, `CodeBlockCtx`, `PersistFlagCtx`,
`ContentCtx`, `ErrorModeCtx`). Two delivery mechanisms meant two
override models: replacing an import strategy required constructing a
new container at the call site, while overriding scope state required
knowing which raw key to set — and neither surface was wrappable for
instrumentation.

### Decision

One public Api — `Component` (`ComponentApi`) backed by
`@effectionx/context-api` — carries every context-dependent operation:
`importComponent`, `applyModifiers`, `raise`, `env`, `evalScope`,
`codeBlock`, `persistent`, `content`. The `ctx` parameter is gone from
the expansion signatures, and the raw operational keys are removed from
the public surface. `useCodeBlock()` and `useContent()` remain as
ergonomic aliases.

**Why middleware at `min` for implementations:** middleware installed
in a nested scope runs before inherited middleware, so a component's
own `env`/`evalScope` providers shadow its ancestors' by
short-circuiting — and installing inside `scoped()` removes them on
exit, so siblings never observe each other's state. Runtime providers
(document import, modifier execution, per-component state, error
mode) all install at `min`.

**Why `max` for instrumentation:** `max` middleware wraps outside every
implementation, so tracing, mocking, and overrides can observe or
transform calls without caring which `min` provider is active, and can
delegate with `next(...)` or short-circuit.

**Why defaults instead of mandatory providers:** operations with a
sensible neutral value default to it (`raise` returns the segment,
`env`/`evalScope` are undefined, `persistent` is false), while
operations that cannot proceed without a provider (`importComponent`,
`applyModifiers`, `codeBlock`, `content`) throw named missing-provider
errors that identify the missing installation.

Durable-streams' own contexts (e.g. `DurableContext`) are unchanged: they
store durable runtime state, not overridable core operations.

---

## DEC-013: A red `main` is reported as an issue and gates pull requests; no merge queue

**Status:** Decided (extended 2026-08-18)
**Date:** 2026-08-05

### Context

The `main` ruleset (id `13643935`) carries `deletion`, `non_fast_forward`, and
`pull_request`, and requires the single aggregate check `green`. When this
decision was first taken it required **no status checks at all**, so a failed CI
run on `main` blocked nothing, notified nobody, and sat until someone opened the
Actions tab.

The cost of that is not hypothetical. `main` was red for two consecutive runs
on 2026-08-04 with nothing said, and it was found by someone reading the Actions
tab for an unrelated reason (#332).

Three mechanisms could close the gap, in ascending strength: notify on the
failed `main` run, require status checks on pull requests, or run the checks
against `main` + the pull request in a merge queue before landing.

### Decision

**Notify, by opening an issue.** `.github/workflows/main-health.yml` keeps one
`ci-main-red` issue in step with `main`: opened on red, commented on repeated
red, commented and closed on recovery. It is assigned to the pusher, falling
back to `taras` when that actor cannot be assigned, so the report always
reaches a person.

An issue rather than a chat message or an email: it has an owner, a thread, and
a state that a later green run can clear. It also needs no secret, so it works
from a fresh clone of this repository.

**It reconciles; it does not react.** Every completed CI run wakes it and none
of the delivery's verdict is read. `workflow_run` delivery is unordered, a
re-run delivers an old conclusion, and a delivery filtered on its own conclusion
would still consume the report job's one pending concurrency slot and then
reconcile nothing — so a `cancelled` delivery could evict the only pending
failure. The report is decided from the run the workflow selects instead:
current head, `push` to `main`, highest run number, then highest attempt.

Three properties follow, and each is the answer to a way the first design broke:

- **Markers are trusted by author.** The run and attempt a report covers is
  written into the artifact that reports it, and read back only from artifacts
  the workflow itself wrote. Issue comments are public, so trusting a marker by
  content would let any commenter name the current run and suppress a real
  report. An unreadable marker comments rather than staying silent.
- **Assignment reconciles on its own terms.** Tying it to report content leaves
  a failed assignment permanently unretried, because the marker written by the
  same action then says there is nothing to do.
- **A failed read fails the run.** Reading "no authoritative run" out of a query
  that failed would make an outage indistinguishable from a green `main`.
- **The reporter runs trusted code only.** It holds `issues: write`, so it checks
  out `main` rather than the ref that woke it — everything it executes has to be
  code that was already reviewed. The gate below is the other side of that rule:
  it holds no write permission at all, so it runs the pull request's own
  checkout, and stays changeable by the pull request that changes it.

The report job passes the authoritative red attempt and incident number to the
read-only triage job. A successful rerun of the same CI run can also carry the
incident's earlier failed attempt. The XMD entry starts its diagnostic journal
before collecting GitHub evidence. The journal contains progress and source
identity. Logs, archive payloads and the rendered findings stay in live
evaluation and the findings go to a separate report on the Main Health run. The report job can reconcile newer CI results
while triage reads evidence. When an interrupted npm download is the only cause of CI
failure, Main Health automatically retries the failed jobs once. A successful
recovery needs no flake issue. For other failures, maintainers decide whether
to retry or file a flake issue.

Codex reviews each unresolved observation with its original attempt and bounded
evidence. A missing or ambiguous assertion match is part of that evidence.
When a literal text timeout matches a unique assertion in the named scenario and
region, the report requires its exact diagnostic and assertion citations.
Otherwise Codex selects a supplied diagnostic or records insufficient evidence.
The report quotes the selected diagnostic and labels any hypothesis as
unconfirmed. Credential, provider and transport failures have their own
dispositions. A shared review deadline preserves completed judgments and marks
interrupted or unstarted cases without discarding deterministic findings. The
isolated one-request gateway exposes no tools, verifies the
model identity, and keeps credentials, evidence and replies outside the journal.
Known cases require no model call. CI defaults to `gpt-6-luna` at `low`, with
`CI_TRIAGE_CODEX_MODEL` and `CI_TRIAGE_CODEX_EFFORT` repository variables for
operators. Set the `OPENAI_API_KEY` repository secret to enable trusted runs.

The read-only triage job passes a bounded judgment receipt to a separate
publisher. The publisher matches the receipt to reconciliation and requires
the labeled incident to carry a bot-authored marker for the original failing
attempt. It renders text as data and links the original CI and the diagnostic
artifact. One serialized comment per incident, run and failing attempt can be
upgraded from unavailable to a validated judgment. A same-run recovery can
deliver an earlier judgment without adding a comment for the green attempt.
Only reconciliation opens or closes incidents.


**Required status checks: one, not eight.** GitHub's rule matches check-run
names, and every job is its own check run; there is no built-in check meaning
"the CI workflow passed". Listing the jobs would put a hand-maintained copy of
`ci.yml`'s job list in repository settings, where a job added and not listed is
silently ungated and nothing reports it. The ruleset therefore requires **one**
aggregate check, `green`, and `ci.yml`'s own regression test holds `green.needs`
to every job in the file.

`green` requires each job to produce the result its event calls for. "Succeeded
or was deliberately skipped" was the original rule and it became too weak the
moment a job was conditional: it read a job that never ran as satisfied. So a job
that always runs must succeed outright, and each conditional job is required
exactly where it runs.

**Reporting is not gating, so `main-green` gates.** An issue reaches a person; it
does not stop the next pull request merging onto the base that broke. That is the
worse half of the failure, because work then lands on an unproven `main` and the
next failure cannot be told apart from the one already open. The `main-green` job
withholds `green` from an ordinary pull request until CI has completed
successfully for `main`'s **exact** current head.

Exactness is the whole claim. A successful run for the previous head is precisely
the state a red `main` is in one commit after it broke, so an inexact gate would
pass in the case it exists for. The gate therefore selects the authoritative run
with this decision's own rules — `selectAuthoritative()`, shared with the
reporter rather than reimplemented — and reads `main`'s head a second time after
inspecting the run, because a head that moved in between means the verdict is
about a commit that is no longer the base. Only a `completed` run that concluded
`success`, for a head the second read proves is still current, passes.

**Waiting is what makes exactness affordable.** Answering once put the cost of
`main`'s own build on every pull request opened during it: no verdict had
arrived yet, so the gate failed and asked the author to re-run the job by hand.
Absence of proof was being reported as a main-health verdict. So the gate
converges on one instead — `when()` from `@effectionx/converge`, polling every
fifteen seconds. Absent, queued and in-progress runs are states to wait through;
an advancing head is followed rather than reported as a race, and every
conclusion read about the head `main` has left is discarded, because a stale
failure is no more current than a stale success. A completed unsuccessful run
for the still-current head fails immediately, and a read or parse failure fails
immediately too — neither is something a later poll improves.

The job carries `timeout-minutes: 60`, which is roughly twice a full `main` run,
and the waiter gives up just inside that so the log names what it was still
waiting on. Reaching either bound means this pull request obtained no proof. It
is deliberately not a `MainNotGreen` verdict: nothing about a wait that ran out
says CI failed. The repair label is read before any of this, so a
`ci-main-red-fix` pull request neither reads `main` nor waits on it.

The gate holds `contents: read` and `actions: read` and nothing more. It decides
a required check, so it must not be able to write an issue, a pull request, or
the repository.

It answers about `main` and not about the branch, which is the other half of the
ruleset's job: `main-green` proves the base is healthy, and the ruleset's strict
required-checks policy proves the branch is on top of that base. Neither claim
substitutes for the other, and a gate that read the pull request's merge base
instead would pass on a base `main` had already left behind.

**Repair takes a label, and the label buys one lookup.** A pull request that
restores a red `main` cannot satisfy the gate by construction: the base it would
prove is the broken one. A maintainer applies `ci-main-red-fix` to one pull
request, and it is excused the remote main-health lookup and nothing else — the
labelled pull request runs `composability`, the clean-checkout proof a `main`
push runs, and `green` fails if that job fails or is skipped. So the branch
claiming to repair `main` is proven the way `main` itself is proven.

This is deliberately not a maintainer bypass. No actor, branch name, commit
message or other label grants the exception, the label is visible on the pull
request and in the run's log, and removing it recomputes `green` as an ordinary
pull request — which is why `ci.yml`'s `pull_request` trigger lists `labeled` and
`unlabeled`. The ruleset's own general bypass is removed for the same reason: an
exception that leaves no trace and proves nothing is the mechanism this decision
was taken to avoid.

**Merge queue: still not now.** It is the only mechanism that makes "every commit
provides a clean slate" a guarantee rather than a practice, and it costs a full
serialized run per merge. That tax scales with the slowest job, and `composability`
is roughly eleven minutes on its own (#331). `main-green` buys most of the
guarantee for none of the tax: it cannot prove a pull request against the merge
result, but it does prove the base, which is where the observed breakage came
from. The condition that would change this is unchanged and now measurable — if
the `ci-main-red` issues show `main` breaking often enough that a serialized run
per merge is cheaper than the breakage, adopt it.

### What this does not depend on

The gap is not contingent on `composability` moving to `main` only. That move is
what would make `main` the *sole* place the concurrency and cache-purity
invariants ever execute, and it is not in #313 as it stands — but a red `main`
is already invisible today, and the notification is correct either way.

## DEC-014: Composability proves ownership, not correctness a second time

`deno task verify` was the whole applicable battery run at once, and
`composability` ran that battery again after a clean clone. The load was the
argument: eleven commands reading one `node_modules` was the closest available
proof that nothing there was owned by a build.

Measured, it was mostly not that. At `5542c92` the complete Deno, Node and Bun
suites consumed about 26 of the job's 31 minutes — the same three suites
`test-deno`, `test-node` and `test-bun` already run in parallel on runners of
their own. Compressing them onto one four-core runner made each slower and
produced the composability-only 45m/30m/30m deadlines, one of which killed a
suite that had passed (#538).

**Load is not evidence.** No arbitrary test file proves an ownership boundary by
happening to run for a while; it would have to resolve at the wrong instant, and
nothing arranged for it to. So the claim is narrowed to the one the job exists
to protect:

> After preparation, build and verification operations do not corrupt or replace
> shared repository-owned state while supported runtimes consume it.

and the conflict is staged directly. `deno task build:web` is the real producer
— the one path that reads both `@rjsf/validator-ajv8` manifests, resolves
through the installed tree, and republishes the generated browser module. Deno,
Node and Bun each run the same portable consumer loop against it, resolving and
*reading* a package from the pnpm store, the Deno store and the workspace and
importing the generated module, continuously, for the producer's whole lifetime.
An observer watches the manifests and the generated output from the coordinator.

**Three checks, because no one of them can replace the others.** A build that
replaced a manifest and put the original bytes back compares equal at the end
and has still broken every runtime that resolved through it in between — so the
manifests are held to byte *and* identity while the producer runs, and a final
fingerprint is never accepted as proof that a temporary mutation did not happen.
The generated module is held to a different rule, because replacing it is the
producer's job: every reading must be a whole module, and it is published
through `replaceThroughStaging()` so no reader can see a partial one. And the
comparison of tracked files, `node_modules` and `deno.lock` still runs
afterwards — including after a participant failed, which is exactly when a
dirtied tree would go unnoticed.

A consumer that exits zero without ever cycling beside the producer is a hole,
not a pass, so each records how many cycles it completed before, during and
after, and the report fails on a zero.

**Correctness stays where it already was.** Every check composability stopped
running is still required by `green`: each runtime's complete corpus across the
`test-deno`, `test-node` and `test-bun` shard matrices; the Deno typecheck as a
step of `test-deno` and the Node one as a step of `test-node`; `lint` and `jsr`
as jobs of their own; the documentation check as a step of `smoke`; and the site
check/build pair in `site`. Several of these are steps inside other jobs rather
than jobs, and one runtime's corpus is a matrix rather than one invocation —
which is the point: the requirement is what `green` enforces, not the shape of
the workflow. Composability runs none of them, and `deno task verify` is not a
correctness check; describing it as one is what made the duplication look
free.

The suite-specific deadlines disappear with the suites rather than transferring
to the consumers: the consumers are bounded by the one producer lifetime, not by
how long an application suite takes. What remains is the single 20-minute
ceiling the historical `deno bundle` wedge (denoland/deno#36417) requires, which
also bounds the wait for the consumers to reach their first cycle — a consumer
that never gets there wedges the invocation the same silent way.

## DEC-015: Generated continuation — root-basis membership, and an Operation evaluator

**Status:** Decided

**Date:** 2026-08-25

### Context

A retained `generated_xmd` admission holds the normalized policy it was granted
under, and a continuation was compared against it whole and exactly — the
Workspace roots and selected root included. But those two fields are values of
the run's own mutable progress: every committed Workspace mutation retains
another immutable root and advances the authoritative current root, and
`<Evaluate>` restates its policy from live run storage at every invocation. So
any resume through an admission followed by a Workspace commit — including the
commit the admitted fragment's own write performs — restated a grown root set,
failed the exact comparison, and refused with `CEILING`. A policy derived from
mutable run state can never be restated identically by a partial continuation
whose state has legitimately advanced.

Separately, the evaluator crossed from the durable `Workflow` typing to
Operations through `ephemeral()` bridges, `ephemeral(expand(...))` among them —
an adapter [DEC-034](../packages/durable-streams/specs/DECISIONS.md#dec-034-ephemeral--explicit-escape-hatch-for-non-durable-operations-in-workflows) reserves for intentionally non-durable Operations, wrapped
here around an expansion that yields ordinary durable effects.

### Decision

An admission's `roots` and `selectedRoot` remain exact as-of-admission
provenance in the retained record — no shape or migration change — and a
continuation checks them as a **retained basis, by membership**: every
admission root and the admission's selected root must still be retained, and
the current selected root must be retained, while additional roots and an
advanced current root pass. Loss of any admission root refuses before generated
work, with the unchanged fixed diagnostic. Every non-root term — class
selection, selected pinned identities and forms, request ceilings — still
compares whole, exactly, and in canonical order. This supersedes [DEC-001](#dec-001-workflowt-vs-operationt--the-type-boundary) and
[DEC-002](#dec-002-expansion-generators-are-workflows) only where a generated mixed expansion can yield durable effects: the
evaluator chain (`persistAdmission`, `evaluateGeneratedXmd`,
`evaluateGeneratedFragment`, the host's `admit()`) is typed `Operation`, and no
`ephemeral()` bridge encloses it, so the admission and every nested generated
effect belong to the owning expansion's own durable sequence. `ephemeral()`
remains the valid, explicit adapter for truly non-durable Operations. The
[current generated-admission contract](../architecture.md#agent-permissions-and-generated-xmd)
preserves that distinction.

### Consequences

Removing the bridge is DEC-034 conformance, **not** the continuation
correction: the reproduced resume failed identically with and without
it, and exact journal order does not distinguish the bridge, because a re-run
expansion re-offers the retained sequence either way. The observed defect was
the exact root comparison rejecting the run's own progress, and the membership
basis is what fixes it. No durable-stream protocol, journal or record schema
changes, and no child durable coroutine exists: replay evidence is GX18a–d and
GX22/GX22b–d in `packages/core/tests/generated-xmd.test.ts`.

## DEC-016: Withdraw the unimplemented terminal-grid surface

**Status:** Decided

**Date:** 2026-09-15

### Context

The #729 implementation reserved `<Terminal.Grid>` and `<Terminal>`, published
them through syntax inspection, validated their authored structure, and derived
a row-major layout. It installed no provider: every otherwise valid invocation
ended with a provider-unavailable error before any pane ran. #734 nevertheless
recorded the complete #717 terminal-grid and tmux design as an active contract.

No release contains those commits, no provider implementing the contract has
merged, and no released durable terminal-grid record requires compatibility.
The accepted names and ownership also changed while the unmerged implementation
was developed. Keeping the stub would turn an implementation placeholder into
a public compatibility burden before the product has established the
interaction model it needs.

### Decision

`<Terminal.Grid>` and `<Terminal>` are not XMD structural syntax. Core does not
reserve, validate, expand, place, journal, or replay them, and syntax inspection
does not advertise them. There is no alias or migration reader for the
unreleased provisional surface.

The terminal-grid lifecycle, pane launcher, pane-terminal ownership, and tmux
provider contracts are withdrawn from the active architecture and executable
specifications. The #726 spike remains historical engineering evidence only; it
does not define current product behavior.

Root `<Session.Launch>` is unchanged. It continues to own the one foreground
terminal through the established native-launch, session-identity, durability,
and teardown contracts. Codex and Claude support remain independent of any grid
or multiplexer.

The generic installed-structural boundary remains the only extension mechanism
for structural syntax supplied outside core. This decision defines no
replacement grid, pane, multiplexer, session viewer, or REPL interface.

### Consequences

A document using either withdrawn name receives ordinary component resolution:
an installed or repository component may claim it, and an unresolved name is a
missing component rather than a terminal-grid diagnostic. No durable migration
is necessary because the mainline stub never produced a grid journal record and
was never released.

Removing the surface is surgical rather than a commit revert. The unrelated
catalog corrections that landed with #729, the generic structural installation
work from #806, and every root native-launch change remain.

## DEC-017: Plan information requests — delivery history

**Status:** Historical delivery record; current rules remain in the
[architecture](../architecture.md#plan-information-requests) and
[Plan specification](plan-command-spec.md).

**Date:** 2026-09-07 (the accepted Evaluate forms and ordinary-output changes,
`d56d5ba016150b7750384ba4a2ba81f56a5b1ab9` and
`426df00656a9a38087e2c961454a9b8015161f4a`).

The following amendment and sequence were recorded during delivery. References
to this stack describe that historical sequence, rather than prerequisites for
current use. The later 2026-10-14 correction
`cdcfe328f1c8ec0cd7a62329a99d17b7edd60d1e` preserves ordinary host-governed reads
throughout the trusted Plan frame while refusing mutations.

### Delivery status and standing of this amendment

This section records the Product Owner's #762 amendment against
`1a7b96ab6c75f29fcf82513017f6daabab4d0d82`. PR #776 delivers protected Syntax
routing and PR #786 the ordinary generated output and `as` bindings the requests
compose with. The contracts below replace the earlier Planner artifacts'
Syntax-only child execution, prohibition on file reads, output-only context, and
profile-owned evaluation limits.

Everything below is delivered on this stack. The shared ordinary read profile —
`xmd run` and every `host="run"` child stating one profile whose read table is
canonical self-closing `<File />`, canonical self-closing `<Glob />` and exact
canonical protected self-closing `<Syntax />`, with the write table unchanged.
Every built-in structural construct inside generated evaluation, with ordinary
semantics and whole-fragment preflight across every alternative and nested body.
The lexical response classifier, the eight-request loop the packaged `<Plan>`
owns, and the narrow typed recovery around the public throwing `<Evaluate>`.

### Delivery order and deferred access policy

After #776 and #786, delivery is three independently reviewed PRs, all of them
on this stack:

1. **Shared read profile.** Canonical self-closing Glob and canonical protected
   Syntax join self-closing File in the ordinary `read` table, through their
   captured capabilities and the existing component-answer route, preserving
   ordinary value, binding, persistence and replay behavior. The shared write
   table is unchanged.
2. **Generated structural constructs.** Every built-in structural construct
   becomes available inside generated evaluation with its ordinary semantics,
   declarative expressions and fragment-local bindings. Preflight validates
   every branch and nested body before any effect, and every effectful component
   reached through a construct stays limited by the selected permission.
3. **The Plan loop.** Both command hosts install the shared profile, and Plan
   gains the classifier, prompts, narrow typed recovery, counters, records,
   progress, disclosure, journal behavior and the source/npm/compiled journeys.

No temporary Plan-private evaluator bridges them.

[#787](https://github.com/taras/executable.md/issues/787) owns question-based
selection and request-aware rewriting of relevant Syntax documentation; explicit
`names` lookup here does not wait for it.
[#788](https://github.com/taras/executable.md/issues/788) owns the general
`<Timeout>` component, which is why this design adds no Plan-local deadline.
[#777](https://github.com/taras/executable.md/issues/777) owns the later workspace
selection and user-approval escalation policy. Existing host containment remains
in force with its stable-namespace limitation; #227 owns concurrent
path-replacement hardening. Deferring those decisions does not defer File or
Glob reads. #679 remains separate evaluation work after product delivery.

## DEC-018: REPL entries take no shared Git directory lock

**Status:** Decided

**Date:** 2026-11-23

### Context

Every new write, deletion, directory, local Git operation and Worktree
selection in a REPL entry took an exclusive kernel lock on a sidecar keyed by
the checkout's common Git directory, and held it until the entry was torn
down. Two real sessions sharing one `.git` each selected a directory
successfully and then met `CommonDirectoryLeaseError` on their next change, so
neither could admit successors. The lock excluded only other XMD entries, not
editors, shells or Git itself.

### Decision

A REPL entry, including one a Sidekick submits, takes no lock on a shared Git
directory. Entries share an ambient checkout and its repository the way two
shells do, and native Git commands meet only Git's own locks. A managed slot
remains the one REPL hold: one entry at a time owns a managed checkout, and a
restored placement reacquires its slot at the first new operation inside it.
Managed checkout ownership, placement admission and authorization are
unchanged.

### Consequences

`CommonDirectoryLeaseError` and its sidecar path are removed. A sidecar an older
`xmd` still holds is never opened. Two entries changing one checkout can now
interleave their edits and their Git commands, as two shells can.

## DEC-019: A checks watch waits for every reported check

**Status:** Decided

**Date:** 2026-11-23

### Context

`<PullRequest.Checks watch>` (#1459) needed a rule for which checks decide that
CI has finished. The candidates were every reported check, an explicit
required set, or GitHub's effective required checks from branch protection and
rulesets. The snapshot already exposes the reported checks; an explicit list
would need syntax for names that have not registered yet, and automatic
discovery would need an authoritative effective set and a policy for when it is
unavailable.

### Decision

A watch observes every check run and commit status reported for the pinned
head and waits until every one has settled, including after one has already
failed. Successful, skipped and neutral results pass; terminal failures,
errors, cancellation, timeout and action-required results fail. An empty
collection keeps waiting. A watch runs without a deadline unless the caller
supplies `timeoutSeconds`. Expiry returns `incomplete` with the latest accepted
collection. Omitting `watch` keeps the snapshot array
contract. Post-merge verification of a specific workflow attempt stays with
`gh`. The contract is
[git-spec.md §4.4](git-spec.md#44-watching-checks).

### Consequences

An optional check that fails makes the outcome `failure`. A check that has not
registered by the time every reported check has settled is not waited for. No required-check syntax
exists; adding one is a separate decision.


## DEC-020: Match authorized project files before disclosure

Issue #1428 adopts literal matching inside the authorized provider observation.
Check the file for a match. If a match is found, check the entire file for
secrets before returning the match or using it to decide whether there’s another
page. A miss skips detection. Fresh reference opens still check access and
complete-file disclosure. The
[Workspace Search contract](repl-spec.md#workspace-search) owns this behavior.

In paired Sidekick trials on the #1428 checkout with 50 synthetic REPL entries,
matched and absent first pages fell from 2.13–2.14 s to 1.05–1.07 s. Both
orders read the same 2,516 files. A separate 64-file synthetic fixture returned
identical empty pages for an absent query and a query found only in withheld
files. The latter took about 86 ms longer with match-first ordering. The
decision accepts this timing distinction while withholding result identities,
counts and continuations. REPL history processing keeps its existing order.

## DEC-021: Use the REPL GitHub read policy for repository search

[PR #1531](https://github.com/taras/executable.md/pull/1531) installed retained
search in REPL entries and required a repository allowlist. This
made finding a PR require extra authorization even when the same entry could
already read the PR. [Issue #1682](https://github.com/taras/executable.md/issues/1682)
supersedes that REPL admission decision. Search now shares the
[REPL GitHub read policy](repl-spec.md#the-issue-an-entry-filed-and-the-one-it-read).
The authenticated Repository selection still determines where to search.
The [search specification](git-spec.md#51-github-repository-search)
owns that boundary and the existing ordinary-run allowlist policy.

## DEC-022: Recover a lost provisional owner once, from the provider

During the ACPX 0.27 upgrade a strong first Prompt whose provisional owner was
lost after ensure was reconnected cold beneath its pending handle: the released
`-32603`/`-32002` fallback created another ACP session and promoted a record
that asserted no native identity. The first architecture review concluded the
provider could not enforce the invariant and proposed two vendor refusal sites.
That conclusion was too broad. A provider status check cannot close the race,
but a provider callback at the runtime's process-admission boundary can: the
released `processLifecycle.onBeforeSpawn` refuses a launch before any process
exists, and `onAcpMessage` reports an outbound prompt before it is written.
The vendor refusal proposal and its upstream prerequisites are withdrawn; the
materialization patch is unchanged.

The user approved transparent recovery: one fresh preparation for a positively
identified provisional-owner loss before transport handoff, inside the same
authorized operation, never for native launch materialization, and never after
a prompt was handed to a transport. The maintainer then approved outcome-based
diagnostic retention: one bounded recovery observation travels with the owning
Prompt's acknowledged outcome through the existing audit and Journal, with no
durable write or acknowledgment before replacement. That withdraws the inferred
requirement for a pre-replacement persistence gate. The
[Creation contract](acp-client-spec.md#acpx-provider) owns eligibility and the
[Prompt recovery diagnostics contract](acp-client-spec.md#prompt-recovery-diagnostics)
owns retention. Evidence: `artifacts/acpx-027-upgrade/transparent-recovery-design/`
(ARCHITECTURE.md, DIAGNOSTICS.md, REPORT.md and its receipts).

## DEC-023: A REPL Git element acts on the checkout its directory is in

[Issue #1720](https://github.com/taras/executable.md/issues/1720) reported
`<Git.Push />` inside `<TempDir><Dir path="work">` failing with unknown host
state against a reachable local origin. The REPL places `<TempDir>` inside the
launch project, so `work` was a repository nested in the launch checkout. The
REPL found its ambient repository once, from the launch project, and routed a
Git element by path prefix alone. The element therefore acted on the outer
launch checkout and tried to publish that checkout's branch to its origin.

The REPL is for experimenting, and an author or agent who builds a scratch
repository and enters it with `<Dir>` means that repository. The user chose to
make the directory decide: outside a lexical Repository, each Git element acts
on the checkout its own working directory is in, as Git reports it. This
replaces the rule that the selected project is the basis for ambient Git
discovery. A `<Repository>` wrapper does not serve this: it clones its locator
into a managed checkout, so it acts on a copy rather than the scratch repository
itself. Keeping the launch checkout silently acts on the wrong repository.

The change is limited to the REPL. Lexical Repository and Worktree routing,
file retention coverage, commit identity and an ordinary `xmd run`'s
once-per-execution discovery are unchanged. Whether `xmd run` should adopt the
same rule is a separate decision.

## DEC-024: Transcript Clear lands at the saved unfiltered position from its first frame

[Issue #1748](https://github.com/taras/executable.md/issues/1748) replaces the
`All sessions` menu with peer Sessions and Transcript tabs grouped by
originating Round. Three presentation choices were open, and the maintainer
settled them.

Round dividers are compact: the Round's number, followed by the Round's status
after a middle dot when it failed, was interrupted or is running. The earlier
`── Round n ──` separator's rules carried nothing, while the status makes an
exceptional Round findable while scrolling.

A REPL that starts or reopens a location opens Transcript at its latest Round,
following new messages. This is the follow rule the reading already has at its
bottom, so a reopened reading and a live one agree.

Clearing an exact-session filter restores the unfiltered Transcript's saved
position when the reader scrolled away from the latest Round, and lands at the
latest Round otherwise. The first frame Clear draws is already at that
position. Clear and a tab change restored focus to a tab heading, and the
window kept its stored offset for any focus restore. Without a saved position
that offset was the top of the reading, so the first frame showed the first
Round and the next frame jumped to the latest. The same held offset applied
when Clear or a tab return restored a row the reader had focused while
following, so growth or a resize while away drew an older Round and stopped
following. Only **Back**, which returns a row to its physical terminal row,
now holds a following reading at its stored offset. Clear and a tab return
still restore focus to the remembered row when the latest Round's frame
draws it.

## DEC-025: A settled entry's instruction outcomes travel in its root document result

[Issue #1706](https://github.com/taras/executable.md/issues/1706) colours each
instruction's angle brackets green when it returned and red when it failed, and
keeps that colouring after the Round settles and when a file is reopened. The
Round's own status could not stand in for its instructions: a failed Round can
hold returned instructions, and a successful one can hold an instruction that
never ran. Live lifecycle state could not either, because it ends with the
entry and a reopened file has none.

The outcomes are recorded in the existing root document result, as an optional
REPL-owned `replInstructionOutcomes` member written before the root Close is
appended. They do not get a durable step, a format layer, a Core API, a separate
file or anything replay reads. An occurrence is identified by its entry-local
lifecycle ID, its authored source and its opening-delimiter offset. The
offset alone cannot tell an authored instruction from imported or generated
text at the same position, so those are excluded. Repeated settlements
colour a delimiter only when they agree. The record exists only once the Close
is acknowledged. Histories without it, unfinished entries and prefixes that end
before the Close therefore keep source colours instead of guessing. A record
that cannot be read takes the existing unreadable-history refusal.
[The REPL specification](repl-spec.md#what-a-settled-entry-recorded-about-its-instructions)
owns current behavior.

## DEC-026: A local directory can be selected as a Plugin

**Status:** Decided

**Date:** 2026-12-21

### Context

A Plugin in this repository is a package directory with a manifest.
`--plugin` accepted a module file or a bare package, so an operator had to know
which file inside the directory was the entry module.

### Decision

`--plugin=./<directory>` resolves a local directory to the entry module its
`package.json` names. Files and bare packages resolve as before, and the loaded
Plugin installs through the contract every other Plugin uses.
[The language specification](executable-mdx-spec.md#plugins) owns the rule.

### Consequences

The compiled binary loads such a directory from a checkout without carrying any
of its dependencies. An experimental command and its environment switch left XMD
for a Plugin selected this way, with no compatibility promise for what they
wrote. [The Plugin's decision log](../packages/workflow/decisions.md) records that
move and the decisions behind it.

## DEC-027: Git names that operators and records hold do not change

**Status:** Decided

**Date:** 2026-12-21

### Context

Some names in `@executablemd/git` still carry the word "workflow". They belong to
the Git behavior ordinary `xmd run` and REPL entries use, not to an optional
feature.

### Decision

These names stay:

| Name | Who holds it |
| --- | --- |
| `XMD_WORKFLOW_GITHUB_ISSUES`, `XMD_WORKFLOW_GITHUB_PULL_REQUESTS` | Operators who configure GitHub access for `xmd run` |
| Component origin `@executablemd/workflow/composition` | Component identity, the [construct inventory](construct-inventory.md) and retained records |
| `executablemd.workflow.composition.*` Api names | Separately loaded copies of the package, which find each other by name |
| Git identity `Executable.md workflow` | Git state written when no caller identity is supplied; an ordinary commit uses the caller's |
| User-Agent `executablemd-workflow` | GitHub request logs and any policy matched to them |

### Consequences

Operators change nothing, and existing journals still replay. The words are
labels: none of them selects a mode or an optional feature. A rename would need
its own decision and a migration for each holder.

## DEC-028: A retaining host can create a linked checkout at its own path

**Status:** Decided

**Date:** 2026-12-22

### Context

The workflow Plugin keeps each checkout at a path it chose and works on a
temporary copy. `selectWorktree()` always creates `<slot>/checkout`, and Git
names a worktree's administration after that last segment. The Plugin would have
retained `checkout` and `checkout1` instead of its own names. Moving the checkout
afterwards leaves Git's back-pointer on the old path, so Git reports the worktree
as prunable and the next materialization is refused.

### Decision

The Deno repository handle gains `createWorktree()`. It creates one linked
checkout at the path the caller gives and answers with its creation commit. The
caller keeps selection, locking, siblings, import and cleanup.

### Alternatives

- Rewriting Git's administration after `selectWorktree()` would make the Plugin
  maintain a private Git layout.
- Changing the Plugin's retained paths to end in `/checkout` would change
  retained state to suit another host's layout.
- Exposing the Git session would hand callers a command runner.

### Consequences

The handle has thirteen methods. Managed selection does not change. A caller
that cannot discard its directories after a refusal should use
`selectWorktree()`.

## DEC-029: A retaining host can read what a repository says it is

**Status:** Decided

**Date:** 2026-12-22

### Context

The workflow Plugin rebuilds a checkout from retained files and must prove it
is the one its record names before it runs anything there. It needs the common
Git directory, the object format and the origin's fingerprint.
`ambientRepository()` answers those too, but it starts from the working tree. It
finds nothing in a checkout configured `core.bare` or with a `core.worktree`
elsewhere, and both of those attach and publish today.

### Decision

The Deno repository handle gains `inspectRepository()`, and the Deno host surface
exports its result type `RepositoryInspection`. It answers for exactly the
directory it is given. The caller chooses which directory to ask about, compares
the answer with its record, and decides what to refuse and in which order.

### Alternatives

- Using `ambientRepository()` would refuse checkouts that work today.
- Three separate reads would publish three methods for one question.
- Returning the configured URL would hand every caller a value that can carry a
  credential, when a comparison needs only the fingerprint.
- Passing the expected identity in and answering yes or no would move the
  caller's refusal order and wording into this package.

### Consequences

The handle has fourteen methods. The origin is read whenever a repository is
found, so a caller that needs only `commonDirectory` pays for one more local Git
command.

## DEC-030: A retaining host can install project reads under its own policy

**Status:** Decided

**Date:** 2026-12-22

### Context

A workflow run reads only the projects its operator listed, at the endpoint that
configuration names, and retains each read under the run.
`useReplProjectItems()` fixes the REPL's policy instead: it has no list, uses the
REPL's API base, retains under the entry and allows `watch`. The Plugin could
not add its list around that installer, because the operations it would wrap are
private.

### Decision

`@executablemd/git/deno` exports the existing installer `useProjectItems()`, the
parser `projectTarget()`, and the types `RetainedProjectReads` and
`ProjectTarget`. The host states the owner, the API base for each project and
whether `watch` may wait. The Product Owner approved exactly these four names.

### Alternatives

- A second fixed installer for workflow runs would put one Plugin's environment
  variable and policy in the Git package.
- Publishing the project operations as contextual APIs would let any middleware
  answer a read.
- Parsing project URLs in the Plugin would leave two grammars deciding one
  access list.

### Consequences

A host that passes a `baseUrl()` which never refuses reads any project its
credential reaches. The pull-request, search and check-log installers keep their
fixed policies.

## DEC-031: One installer gives a retaining host its GitHub reads

**Status:** Decided

**Date:** 2026-12-22

### Context

A workflow run reads pull requests, searches a repository and saves check logs
under one operator list and endpoint, and retains each one under the run. The
workflow Plugin assembled these from seven private parts of the Git package,
two of which can open a GitHub session. The REPL's installers fix a different
policy: they have no list, use the REPL's API base, retain under the entry and
write logs to host files.

### Decision

`@executablemd/git/deno` exports the installer `useRetainedGitHubReads()` and the
types `RetainedGitHubReads` and `CheckLogRetention`. The host states the run, the
retained repository's locator, the log root and how a log commits with its
receipt. The Git package owns everything else, including the list and endpoint.
The Product Owner approved exactly these three names.

### Alternatives

- Three installers would each need the policy, or a public resolver that can open
  a session.
- Publishing the read execution API would hand any middleware the transport, so
  it could answer or repeat an admitted read.
- Giving the REPL's installers a policy argument would change their signatures
  and still need a public policy type.
- A plain write callback for logs could not commit the file and the receipt in
  one transaction, because the host has to create the effect.

### Consequences

`owner()` names a run only. A host cannot state its own list, endpoint or
transport, so a suite that substitutes GitHub does it through a private
installer beside the public one. The REPL's installers do not change.

## DEC-032: The native Bun rows validate the lock before a frozen install

**Status:** Decided

**Date:** 2026-12-23

### Context

The five `standalone-bun` rows ran a bare `bun install`. With a dependency removed
from one manifest it exits zero and rewrites `bun.lock`. `--frozen-lockfile` also
exits zero and follows the edited manifest: the member loses its own link, and
the unchanged lock no longer describes the tree. The member may still resolve the
package through the root's link, so a row can pass with the declaration missing.

### Decision

The rows run one command, `scripts/setup-bun-deps.ts`. It compares every
workspace manifest with `bun.lock` in both directions, then runs one frozen,
isolated install with scripts disabled into a checkout that has no
`node_modules`. It is the dependency phase of setup and nothing more: `deno task
setup` remains the only way to prepare a contributor's worktree.

### Alternatives

- `--frozen-lockfile` alone does not see a removal.
- Installing and comparing afterwards would fetch and link a stale tree first.
- Installing over an existing tree would relink it, and a relinked tree hides what
  a fresh one lacks.
- Reading `bun.lock` through its existing Zod schema needs an installed package to
  decide whether to install.

### Consequences

Every native row fails before it downloads a package when a member is added or
removed, or a compared manifest field changes, and `bun.lock` does not follow. The
compared fields are `name`, `version`, `bin`, `dependencies` and
`devDependencies`, so a version bump is included. The manifest fields the
specification lists as unsupported, and any lock shape outside its table, are
refused until support is added. Edits that change neither the lock nor the
install, such as to `exports`, pass. A failed checkout is discarded and never
repaired.

## DEC-033: Bun prepares the Claude snapshot from a lock it derives

**Status:** Decided

**Date:** 2026-12-24

### Context

Preparing the Claude snapshot runs `npm ci` and Node, whichever runtime the
contributor uses. A checkout prepared with Bun alone needs the same bytes from
Bun. Upstream pins its dependencies in `package-lock.json`, and Bun installs a
frozen tree only from a `bun.lock`, which upstream does not have.

### Decision

One builder verifies, patches, compiles and packs. It takes the programs that
install and compile as a choice: npm and Node by default, Bun from
`scripts/prepare-claude-bun.ts`. The Bun choice derives `bun.lock` offline from
the verified `package-lock.json`, refuses any result but the one digest recorded
beside it, and installs that lock frozen. The digest is a constant of the Bun
script. It is not a field of the recipe, whose input hash covers only the fields
its schema names and would not have covered it.

The five native rows each rebuild the module once in scratch and compare it with
the one Deno prepared. The module Deno prepared stays the input of every suite and
of every release.

### Alternatives

- Committing the derived lock would add a second tracked copy of what
  `package-lock.json` already decides. It remains the answer if a host ever
  derives other bytes.
- A digest for each host would accept a difference nobody had explained.
- Comparing the package sets of the two locks would miss a difference in where a
  duplicate is placed, which the sets do not show.
- A second builder for Bun would let the two verify different things.

### Consequences

Bun 1.5.0 is part of the derivation, so changing the Bun pin or the recipe's
`package-lock.json` means reviewing the derived lock and recording its digest
again. Each native row downloads the producer's packages into an empty cache of
its own. `deno task setup` prepares a contributor's checkout as before and needs
Node and npm.

## DEC-034: Bun prepares the terminal runtime with the encoder Deno uses

**Status:** Decided

**Date:** 2026-12-24

### Context

The terminal runtime carries its engine as a Brotli stream, and the recipe pins that
stream. Upstream's generator makes it with Deno's `node:zlib`. Bun's `node:zlib` has
a different encoder and makes a shorter stream that decodes to the same engine.
A checkout prepared with Bun alone needs the bytes that ship.

### Decision

Bun compiles the encoder Deno uses, the Rust crate `brotli` 6.0.0, to WASM from
locked source on each preparation, and runs upstream's generator with its one import
pointed at that encoder. Everything else is the build `deno task deps` runs. The
digests this needs are constants of `scripts/prepare-tty-bun.ts`: the recipe's schema
drops keys it does not name, so a digest added there would check nothing.

The four POSIX `standalone-bun` rows each rebuild the runtime in scratch and compare
it with the one Deno prepared. Windows verifies the bytes it was given. A row that is
assigned a rebuild never falls back to verifying.

A tool that cannot be shown to have stopped ends the preparation, and its scratch
stays. Waiting without a limit could hang on a process nobody reaps, and removing the
scratch could take files from under a compiler that is still writing.

### Alternatives

- Accepting any stream that decodes to the engine would give the runtime two
  identities, and a check of its hash would no longer prove what ships.
- Recording Bun's stream would change shipped bytes for a preparation detail, and tie
  them to Bun's encoder instead.
- A native build of the crate uses the host's `log2f`, which can differ between
  machines.
- Replacing Bun's `node:zlib` with a preload would also reach the decoder that the
  generated module imports. Bun does not let a plugin override a built-in.
- Tracking the built encoder would add a binary that no reviewer can read.
- Building on Windows needs an owner for the process trees of Cargo and clang there,
  which does not exist.

### Consequences

A Bun preparation needs Rustup, Git and tar, and downloads a Rust toolchain each
time. The match with Deno's encoder is measured for this engine, so any new engine,
generator, Deno, Rust or crate has to be measured again
([the producer's provenance](../packages/cli/vendor/tty/PROVENANCE.md)). A Windows
contributor needs a runtime from a macOS or Linux checkout of the same commit.

## DEC-035: A question's fields are written inside `<Elicit>`

**Status:** Decided

**Date:** 2026-12-23

### Context

A document had to write a JSON Schema to ask for two values, and a terminal had
to reconstruct a form from that schema. A schema has no place for some of what a
form needs, such as the difference between an untouched field and an empty one,
so each surface guessed.

### Decision

Fields are elements written directly inside `<Elicit>`. `name` identifies the
answer property and `as` on the `<Elicit>` captures the whole answer. The
vocabulary is that of XForms: `<Form.Input>` for single-line text, a number or a
checkbox, `<Form.Select1>` holding `<Form.Item>` choices for one of several, and
`<Form.Secret>` for a password.

The fields travel on the existing Elicitation request beside the schema derived
from them. A provider presents the fields and submits a draft; Core decodes it,
validates it and records the answer. Fields are the only way a document writes a
question: `<Elicit>` takes no `schema` prop, and a rule stricter than a field states
is a `<Parse>` of the answer. A host still asks with a schema of its own through the
Elicitation Api.

Each is an ordinary component name that core's `<Elicit>` reads from its
children, as `<Scenario>` reads its steps.

### Alternatives

- Reserving these names as structural syntax would take them from every
  repository and offer them to generated XMD, which receives structural names
  without selecting them.
- A component that registers its field while the content expands would let the
  content's effects run before the question is known to be valid.
- A separate operation for forms would skip a nearer provider that only answers
  schemas, and `<Answers>` with it.
- Drawing the form from the derived schema would bring back the reconstruction
  this replaces.

### Consequences

A provider has to be able to show fields. The REPL shows them for a Round's
question and a Sidekick's, `xmd run` and nested `host="run"` children show them
in the terminal and refuse them without one, and `xmd plan` and embedded
`<Plan>` ask for their review the same way on stderr. A workflow run suspends
with the schema they derive.
A child REPL's question crosses to its client as the derived schema, in the envelope
schema questions already use. Core reads the fields back from it only when they
derive that exact schema again. This is the author's own form arriving, and not a
form reconstructed from a schema somebody else wrote, so the envelope gains nothing.
The browser form draws from the derived schema and states choices and checkboxes
its own way, because its library chooses the first option for the person and leaves
an untouched checkbox out of the answer.
Generated XMD may write fields inside an admitted `<Elicit>` where the host
selects `"fields"` beside its paired form. The implementation cannot answer for
the host's providers, so the default is off: a reply is refused before its first
effect rather than after a provider turns the question away. `xmd run`, its nested
runs, a REPL entry and the Sidekick select it. The fields are data that element reads, and no
record names them.
`xmd run` installs no browser fallback: a schema-only request with no other
provider reaches core's missing-provider refusal, while explicit `<WebForm>` or
an embedding host may still use the browser form.
An authored form is checked only on Submit and moves on with Enter, in the REPL
and in `xmd run` alike. Enter still submits a form drawn from a schema. Closing
either form in the REPL keeps its values. In `xmd run` a form cannot be closed:
Ctrl+C stops the run without an answer.
A password's value is cleared whenever its form leaves the screen, and only it is
asked for again when an unfinished document is resumed.
A checkbox cannot be required, because an unchecked one is an answer.
A label is part of the question: changing one refuses a recorded answer.

## DEC-036: Two native rows rebuild the Markdown module and the others verify it

**Status:** Decided

**Date:** 2026-12-24

### Context

A checkout prepared with Bun alone needs the exact Markdown module that Deno
prepares. The recipe pins one compiler, one lock and the bytes they produce, but not
every host's build of that compiler produces them. On Apple silicon it does. The
Intel Mac build of the same pinned toolchain, run under Rosetta, gives a module of
the same length that differs in 44,718 positions, in code as well as data, wherever
the Cargo cache is. Native Intel, Windows and Linux arm64 builds have not been
measured.

### Decision

Bun runs the build Deno runs, through `scripts/prepare-markdown-bun.ts`. Of the five
`standalone-bun` rows, Linux x64 and Apple silicon rebuild the module from empty Rust
homes and compare it with the one Deno prepared on Linux x64. The other three verify
the bytes they were given against the recipe and start no compiler. A row that is
assigned a rebuild never falls back to verifying. All five run those bytes in their
suites.

### Alternatives

- Rebuilding on every row would require each release host to be a Rust producer, and
  would fail on a compiler difference that no user of the module meets.
- A digest for each host would accept a difference nobody had explained.
- Verifying on every row would never show that Bun can produce the module.

### Consequences

The module has one identity on every platform. A contributor on a host outside the
two rebuilding ones needs a module from a trusted host at the same commit, which the
specification describes how to carry. Verification proves content and not origin.
Making another host a producer means measuring it first.

## DEC-037: Bun builds the browser client with a build-local tree-shaking annotation

**Status:** Decided

**Date:** 2026-12-25

### Context

`packages/web`'s browser bundle must omit RJSF's runtime Ajv validator so the
served script carries no runtime schema compiler or executable `Function` path
under the fixed CSP policy. `@rjsf/shadcn` reaches `@rjsf/core`'s test-only
`getTestRegistry`, which imports `@rjsf/validator-ajv8`, and that package ships
without `"sideEffects": false`. On the Deno contributor and release path,
`deno task setup` normalizes installed `@rjsf/validator-ajv8` manifests once
before any build runs (`scripts/lib/side-effect-free.ts`).

A separate native Bun checkout installed by `scripts/setup-bun-deps.ts` has no
manifest-patching step and builds must remain read-only against installed
dependencies. In addition, `Bun.build` and `deno bundle` emit different minified
JavaScript bytes for the same entry point, while stylesheet assembly and font
embedding read the same pinned files.

### Decision

`scripts/build-web-client-bun.ts` bundles `packages/web/client/main.tsx` in
memory with Bun 1.5.0's `Bun.build` inside a separate native checkout. Before
bundling, it verifies `@rjsf/validator-ajv8@6.7.1` in
`packages/web/node_modules`, checks that `sideEffects` is absent or `false`, and
confirms that `Bun.resolveSync("@rjsf/validator-ajv8", "packages/web")` resolves
to that installed member's `lib/index.js`. A build-local `onResolve` plugin
anchored solely to the bare `@rjsf/validator-ajv8` specifier returns that
verified path with `sideEffects: false`. Deep imports such as
`@rjsf/validator-ajv8/lib/createPrecompiledValidator.js` continue through ordinary
resolution.

Both builders share `scripts/lib/web-client-assets.ts` for theme and font
package verification, verbatim stylesheet concatenation, WOFF2 base64 embedding
and staged atomic publication, and `scripts/lib/web-client-module.ts` for module
serialization. Each builder supplies its own installed `node_modules` directory
explicitly.

JavaScript output is independently deterministic under each pinned bundler: two
clean Bun builds produce byte-identical JavaScript, CSS and module bytes, with
no requirement that Bun and Deno emit identical JavaScript and no recipe digest
for `clientJs` or `client-bundle.ts`. Stylesheet output matches byte-for-byte
between both builders from the same inputs.

All five `standalone-bun` rows build to private scratch paths and serve the
freshly built candidate through `liveForm`. The Linux-prepared generated modules
from `standalone-bun-inputs`, including Web, remain the input to every native
compiled executable and every release.

### Alternatives

- Patching `packages/web/node_modules/@rjsf/validator-ajv8/package.json` in Bun
  checkouts would mutate installed dependency state and risk concurrent reader
  breakage.
- Requiring cross-bundler JavaScript byte equality or recording a JavaScript
  digest would tie the contract to one minifier's output.
- Replacing `@rjsf/validator-ajv8` with an empty virtual module would risk
  masking real resolution changes and would not isolate the single bare import
  edge.
- Moving contributor setup or release packaging onto Bun in the same change
  would violate the staged rollout before unified Bun setup exists.

### Consequences

Contributor setup (`deno task setup`), `deno task build:web`, manifest
normalization and every release packaging job remain unchanged. The native Bun
builder requires Bun 1.5.0 and refuses a Deno-prepared worktree. Any upgrade to
`@rjsf/validator-ajv8` or a new upstream `sideEffects` declaration fails the
build closed before annotation until reviewed.

## DEC-038: Round Output uses the signed upstream Ghostty WASM release

### Context

Round Output needs terminal semantics for captured command text. The
`libghostty-vt` prototype exercised the same WebAssembly on Bun, Deno and Node,
including wide-character tabs, carriage-return progress, colour and split
input. The upstream size-optimized release includes the APIs used by the
prototype and is independent of the release platform.

### Decision

Pin and prepare the official `libghostty-vt` WebAssembly artifact. Verify the
publisher's signature on its checksum manifest before accepting a pin. The
[release process](release-process-spec.md#14-prepared-ghostty-terminal-module)
owns the preparation and publication contract.

### Alternatives

Building the same module from signed source would add a Zig toolchain to
the prepared release inputs. Embedding the upstream release gives each host
the same verified bytes and requires no local Ghostty compiler or installation.

### Consequences

Release preparation verifies the pinned bytes, and compile and runtime consume
the prepared import offline. An upgrade needs fresh provenance and focused
terminal behavior evidence.

## DEC-039: Separate Bun checkouts prepare fresh, verify transfers and build XMD offline

**Status:** Decided

**Date:** 2026-12-25

### Context

The native Bun producers — workspace lock installation
([DEC-032](#dec-032-the-native-bun-rows-validate-the-lock-before-a-frozen-install)),
Claude ([DEC-033](#dec-033-bun-prepares-the-claude-snapshot-from-a-lock-it-derives)),
terminal runtime ([DEC-034](#dec-034-bun-prepares-the-terminal-runtime-with-the-encoder-deno-uses)),
Markdown ([DEC-036](#dec-036-two-native-rows-rebuild-the-markdown-module-and-the-others-verify-it))
and the signed Ghostty terminal module
([DEC-038](#dec-038-round-output-uses-the-signed-upstream-ghostty-wasm-release))
— each operated as an isolated check in CI while contributor checkouts and
releases remained on Deno. Running a Bun-only checkout from source through a
standalone `xmd` binary requires one setup entrypoint that can download once, a
cold readiness record that catches drift before third-party modules load, a
verified transfer path for hosts that do not build Markdown or the terminal
runtime locally, and guarded offline build and compile commands.

In addition, `scripts/prepare-markdown-bun.ts` waited on `kill(-pgid, 0)` in an
unbounded loop after cancellation, which can hang forever on macOS when an
exited descendant remains unreaped, while `scripts/prepare-tty-bun.ts` already
implemented bounded escalation with process-table inspection.

### Decision

A separate fresh checkout prepares once with
`bun --no-install --no-env-file scripts/setup-bun.ts` (adding `--from <dir>`
on receiving hosts) and builds offline with
`bun --no-install --no-env-file scripts/build-bun.ts [--output <path>]` and
`bun --no-install --no-env-file scripts/compile-bun.ts [--output <path>]`.

- **Fresh-tree setup with invalidation first.** `scripts/setup-bun.ts` owns an
  idle disposable checkout and never replaces or repairs an existing
  `node_modules` tree. After syntax, flag and root validation, its first
  mutation unlinks `node_modules/.xmd-bun-prepared.json` before checking the
  fresh tree, host, transfer, lock, install or producers. Repeat setup in an
  already installed checkout therefore invalidates the prior certificate and
  refuses, directing the caller to a new clean checkout.
- **Built-in cold preflight.** Cold entries import only built-ins and local
  neutral modules and check launch flags, native host identity, fixed source,
  recipes, notices, lock/manifests, isolated store layout, conservative runtime
  closure inputs and fixed generated outputs (including non-evaluative
  verification of `packages/cli/generated/ghostty-vt.ts`) against
  `node_modules/.xmd-bun-prepared.json` before dynamically importing Effection.
- **Verified transfers bound to Git commit and tree.** Receiving hosts
  (`x86_64-apple-darwin` and `aarch64-unknown-linux-gnu` for Markdown;
  `x86_64-pc-windows-msvc` for Markdown and tty) admit an external packet
  created by `scripts/bun-transfer.sh` before installation. Admission verifies
  the receipt format, trusted sender target and mode, exact Git commit and tree
  against local tracked bytes, and recipe hashes without executing received
  TypeScript. Cold preflight re-verifies recorded provenance against local
  `HEAD` and `HEAD^{tree}`. Ghostty is never carried in transfer packets: setup
  reuses `prepareGhosttyVt` after tty on every host to fetch and verify the
  pinned upstream asset directly.
- **Shared POSIX process-group teardown.** The bounded POSIX command owner
  (`SIGTERM`, two-second wait, `SIGKILL`, five-second settlement bound,
  `LC_ALL=C ps -A -o pgid= -o stat=` zombie filtering and abandonment on
  unproved settlement) is extracted to `scripts/lib/bun-producer-process.ts`
  and shared by `scripts/prepare-tty-bun.ts` and
  `scripts/prepare-markdown-bun.ts`.
- **Staged offline compilation and preserved Deno route.** Guarded full builds
  validate documentation first and compile to a unique same-filesystem sibling
  renamed once over the target. `scripts/compile-bun.ts` preserves the legacy
  Deno-prepared route only when `node_modules/.xmd-prepared` is present with no
  Bun layout.

### Alternatives

- Repairing or overwriting an existing Bun `node_modules` tree in place would
  mix stale links with fresh installs and complicate concurrent reader safety.
- Trusting transfer packets by module hash alone would not bind transferred
  bytes to the agreed revision, tree and trusted sender.
- Adding the signed upstream Ghostty asset to transfer packets would widen
  packet contents unnecessarily when every host can download and verify the
  identical pinned WASM bytes directly during setup.
- Hashing every file in `node_modules` at cold entry (measured at over 24
  seconds for 78,278 files) would make every offline build slow; entry checks
  the conservative runtime dependency closure and leaves exhaustive state
  comparison to verification.

### Consequences

Contributor worktrees prepared with `deno task setup`, `deno task build`,
lockfiles, JSR/npm packaging and `release.yml` remain unchanged. Separate Bun
checkouts can set up once and build a verified standalone `xmd` binary
completely offline, while `ci.yml`'s `standalone-bun` rows exercise that full
path alongside the existing Linux-reference checks.

## DEC-040: Remove `<WebForm>` and JSON-form generation; retain caller-supplied browser pages in `@executablemd/web`

**Status:** Decided

**Date:** 2026-12-26

### Context

With terminal-native `<Elicit>` forms across `xmd run`, `xmd plan`, `<Plan>`,
and the REPL (DEC-035), the CLI no longer uses browser-based JSON Schema forms
for elicitation. Keeping `<WebForm>`, `installWebElicitation()`, RJSF, React,
Ajv browser compilation, and the generated browser client bundle carried heavy
dependencies, a custom client build step, and a second form surface that no CLI
profile relied on.

At the same time, hosting a caller-supplied HTML page on loopback and waiting
for a single validated browser submission remains a useful, self-contained
primitive for future hosts and tools.

### Decision

Remove all JSON-form functionality from `@executablemd/web` and the CLI:
`<WebForm>`, `installWebComponents()`, `useWebComponents()`,
`installWebElicitation()`, JSON Schema / `uiSchema` form generation, the React /
RJSF / Ajv client bundle, and `build:web` (superseding
[DEC-037](#dec-037-bun-builds-the-browser-client-with-a-build-local-tree-shaking-annotation)).

Retain `@executablemd/web` as a lean loopback page-hosting and single-submission
wait package exporting `usePageServer()`, `livePage()`, `FormOpener`,
`FormResponder`, `submitForm()`, `renderBody()`, `CONTENT_SECURITY_POLICY`,
`SECURITY_HEADERS`, `parseJson()`, and `parseJsonObject()` (contract in
[specs/web-form-spec.md](web-form-spec.md)).

### Alternatives

- Keeping `<WebForm>` and its RJSF/React/Ajv client stack alongside terminal
  elicitation would preserve a large dependency graph and dual build pipeline
  for an unused form surface.
- Deleting `@executablemd/web` altogether would discard the hardened loopback
  server, CSP enforcement, single-submission reservation, observed `204`
  settlement, opener/responder seams, and Markdown body sanitizer.

### Consequences

- CLI commands and `xmd syntax` no longer register or document `<WebForm>`.
- `@executablemd/web` ships no generated browser bundle and relaxes its CSP to
  neither `style-src-attr 'unsafe-inline'` nor `font-src data:`.
- Callers that want a browser interaction supply their own HTML, declared
  same-origin assets, and optional synchronous `validate(value)` hook to
  `usePageServer()` or `livePage()`.

## DEC-041: Claude's dependencies are carried and checked against what is carried

**Status:** Decided

**Date:** 2026-12-27

### Context

The Claude adapter imports two packages. npm resolved them on each host at first
use, so that use needed npm and a registry, two hosts could run different versions,
and a file edited in either package ran unnoticed.

### Decision

The prepared Claude module carries both packages in an archive of its own, built
from the lock the preparation already verifies. The adapter's archive is unchanged,
and so are its digest, its path and every session key made from them. A tree is
compared with the carried files before each use. It is replaced at the same path
when a dependency differs.

### Alternatives

- Bundling the packages into the adapter would change its digest, and with it the
  key of every existing session.
- Recording a dependency digest in the marker could not vouch for a tree that npm
  installed, and would change what other releases read there.
- Checking only the trees this build wrote would leave npm's unverified.
- Carrying the packages whole would add declarations and sources that no host runs.

### Consequences

A tree whose dependencies npm resolved to other versions is replaced once, at the
next use. A new dependency upstream stops the preparation until the recipe pins it.
The module grows by 5.8 MB, and checking a tree reads 282 more files.

## DEC-042: The standalone Bun executable runs Codex's adapter itself

**Status:** Decided

**Date:** 2026-12-27

### Context

A carried adapter is a JavaScript file that `node` ran, so an executable that carries
its own runtime still needed Node installed. The launch vector was also what a saved
session recorded, and ACPX continues a record in place only when the two agree.

### Decision

The build compiles the adapter into the executable from the archive's verified bytes.
The executable starts itself with an internal first argument, the provider and the
archive's digest, and that process becomes the adapter. It writes no adapter tree and
reads none. The live vector and the recorded one are separate. Records keep
`["node", <entry>]`, and the provider's private store view translates between them.

Diagnosis is unchanged. Its own `node` command is its saved identity, so it still
installs the tree, and the executable still carries the archive for it.

### Alternatives

- Recording the new vector would put the executable's path in every session. Moving
  `xmd` would change it, and an older host would find a launch it cannot use.
- `BUN_BE_BUN` makes the executable act as Bun. It is inherited, and a Codex CLI built
  with Bun then acts as Bun too and answers no turn.
- A mode that runs any script would make `xmd` a general runner for files nobody
  verified.
- Running the adapter from the installed tree needs a path argument to defend, a tree
  written on first use, and a comparison of its files at every start.
- Unpacking the archive for the build to read would let a file on disk reach the
  executable after the archive was verified.

### Consequences

Codex needs only its own CLI on the host, and a home it cannot write adapters to is
enough. Starting its adapter loads the whole executable, which takes about a quarter
of a second longer than `node`. The executable grows by the adapter's 1.2 MB beside
the archive, and every start of `xmd` takes about 15 ms longer. An executable replaced
by a build that carries another adapter refuses the earlier one's digest, so a process
still running from before the replacement cannot start Codex again.
[DEC-043](#dec-043-claudes-compiled-adapter-keeps-its-archives-identity) runs Claude's
adapter in the same way.

## DEC-043: Claude's compiled adapter keeps its archive's identity

**Status:** Decided

**Date:** 2026-12-27

### Context

Two lines of Claude's adapter assume that the program running it runs scripts by path.
Its startup hook does, and the SDK it carries starts a JavaScript `claude` with `bun`
whenever Bun runs the SDK. In the standalone executable the first refuses every session
and the second fails on a host with only `node`. Every named Claude session's key is
derived from the digest of the adapter's archive.

### Decision

The key does not change. The standalone build compiles the archive's code with those two
lines replaced, and nothing else has the replacements. The executable reports the
archive's digest for that code. So the digest names the archive a compiled adapter came
from, and a tracked record states what differs from it: the archive, each file, the text
before and after, and the changed file's hash. The build applies each change exactly once
or fails. The hook is a third fixed program of the internal mode, named by the same
provider and digest.

### Alternatives

- Changing the preparation recipe would keep code and archive byte-equal. It would also
  give the adapter a new digest on every host, and every named Claude session a new key
  at upgrade.
- A digest of the executable's own would split one session's key between the hosts that
  share a store.
- Recognising the hook's script by its path inside the executable depends on a layout
  that is Bun's own and differs on Windows.
- Setting `BUN_BE_BUN` for the hook reaches every program the CLI starts.

### Consequences

Claude needs only its own CLI on the host: nothing else for a native one, and `node` for
one installed as a script. A digest alone no longer says that two hosts run the same
bytes. The record does, and a new archive stops the build until its changes are recorded
again. Each session start runs the whole executable once more for the hook, which takes
about a third of a second. The executable grows by 2.4 MB, and every start of it takes
about 40 ms longer.
