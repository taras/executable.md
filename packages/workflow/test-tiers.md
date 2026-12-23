# Workflow run test tiers

The tiers that prove the contracts of [Workflow runs](workflow-spec.md), the
[Workflow Workspace](workflow-workspace-spec.md) and [XMD
artifacts](xmd-artifact-spec.md). Their suites live beneath `tests/`. The
shared tiers these runs rely on, `WB`, `DLC`, `GXC`, `GX`, `WGAC` and `WAP` among
them,
belong to the [Executable MDX
specification](../../specs/executable-mdx-spec.md).

## Tier WBA — Holding retained history to the bundle

Provider-neutral, and portable across every runtime. Defined in §5.3.

| # | Test | Verify |
|---|------|--------|
| WBA1 | Exact history | A history recording exactly this bundle replays without importing again |
| WBA2 | Mismatch | A changed path, hash or content is refused; a name the bundle does not declare is refused as undeclared |
| WBA3 | Wrong kind | A declared name recorded as anything other than a bundled component is refused |
| WBA4 | Repository selection | A repository selection that is not the root is refused |
| WBA5 | Malformed | A member too many, a member too few, a value that is not an object, and a member whose accessor throws are each one fixed diagnostic that publishes nothing |
| WBA6 | Unknown entry | A well-formed workflow selection for an undeclared name is refused |
| WBA7 | Defaults | A registered default keeps replaying by its recorded origin |
| WBA8 | The root | The run's own root import is not held to the bundle |

Every refusal appends nothing and invokes nothing.

## Tier WFD — Reading a workflow's component declaration

Provider-neutral, and portable across every runtime. Defined in
[Workflow workspaces](workflow-workspace-spec.md) §3.

| # | Test | Verify |
|---|------|--------|
| WFD1/WFD2/WFD3 | Normalization | The declaration normalizes against the root's own directory, and the order the author wrote is not the order identity keeps |
| WFD4 | Aliasing | Two names may point at one blob |
| WFD5/WFD6 | Absence | No `workflow` member is no bundle; an empty mapping is refused |
| WFD7/WFD8 | Closed shape | `workflow` declares exactly `components`, a non-empty mapping of name to path |
| WFD9 | Paths | Empty, absolute, backslashed, NUL-bearing, traversing, unnormalized, URL, package, glob, directory and non-`.md` values are each refused |
| WFD10 | Names the engine owns | Structural syntax and core's components cannot be claimed |
| WFD11/WFD12 | Grammar | A key that is not a component name is refused without being printed; a dotted name is accepted |

## Tier WR — Workflow runs

Defined in [Workflow runs](workflow-spec.md).

| # | Test | Verify |
|---|------|--------|
| WR1 | Lifetime | Unreadable before the execution, readable inside it, unreadable after — while the installing scope is still alive |
| WR2 | One value | Every read in one execution answers with the same frozen object |
| WR3 | Isolation | Concurrent executions each read their own run |
| WR4 | Completed journal | The run is restored and Git is never consulted; the replayed output's middleware reads it |
| WR5 | Retired: Git base comparison | Historical Git-definition check removed by #880. Current source-bundle identity is specified in [Workflow runs §9.1](workflow-spec.md#91-what-identifies-a-run) |
| WR6 | Retired: moving Git base | Historical pinned-commit check removed by #880; current workflow definitions retain source bytes rather than resolving branches |
| WR7 | Retired: Git preparation failure | The first-party Git preparation helper was removed by #880. Generic host-preparation failure and replay remain covered by WR18 and WR19 |
| WR8 | A later failure | A document that fails after the run was recorded does not erase it |
| WR9 | No workflow | An execution without a workflow installation invokes no process at all |
| WR20 | One installation, two executions | A host that passes the same installation value to two concurrent executions gets two runs: each journal records its own, each document reads the run its own journal records, a sibling preparing or completing changes neither, repeated reads in one execution answer with the same frozen object, and a later ordinary execution sees no workflow run at all |
| WR10 | No workflow, inside | `getWorkflowRun()` throws inside an execution that installed none |
| WR11 | A malformed record | Refused, and the refusal never quotes what the journal held |
| WR12 | Retired: slow Git base | Historical Git base-resolution concurrency check removed by #880 |
| WR13/WR14 | Seeded journals | A completed and a truncated journal written by hand restore without any live run having happened |
| WR18 | Recorded preparation failure | A programmatic installation raises no missing-evidence objection to its recorded preparation failure; the root does not expand and nothing is appended |
| WR19 | Replaying a failed preparation | A preparation that failed before the root import left the bound pre-root terminal, and the identical execution reads that failure back: no Git, no preparation, no document policy, no root import, no expansion and no append |
| WM1 | A non-delegating handler | A document handler that answers instead of delegating cannot fabricate a successful run: core refuses it, nothing expands, and the journal holds the canonical `workflow_run` record and one failed terminal rather than the handler's value |
| WM2 | A substitute result | A result returned after delegating replaces neither the document nor the recorded run |
| WM3 | Preparation precedes policy | The `workflow_run` record is already in the journal when the first public document handler runs |
| WM4 | A relayed installation | An installation handed to canonical core as an opaque record of closures composes exactly as the constructor's own value does |
| WM5 | Valid observation | A handler that observes and delegates still composes, and the run is unaffected |

## Tier WD — Workflow definitions and storage contracts

Provider-neutral, and portable across every runtime. Defined in
[Workflow runs](workflow-spec.md) §9.

| # | Test | Verify |
|---|------|--------|
| WD1 | Round trip | A descriptor parses, serializes and parses back to the same value |
| WD2/WD3 | Closed shape | An undeclared member is refused, and so is anything that is not an object |
| WD4/WD5/WD6 | Descriptor identity | The current source-bundle descriptor carries neither a version nor a kind discriminator; extra discriminator members refuse, and source hashes have the length and lowercase hexadecimal form required by the declared hash algorithm |
| WD7/WD8 | Root document path | Absolute, backslashed, NUL-bearing, empty, `.`, `..` and unnormalized paths are refused; ordinary nested paths are not |
| WD9 | No echo | A refusal never quotes the value it refused |
| WD10/WD11/WD12 | Stored shapes | Exactly six statuses; both stop-reason variants, and neither a mixture nor a message |
| WD13 | Canonical values | Key order does not change what a value is named |
| WD14/WD15/WD16 | Compatible reuse | Every immutable field is compared and named when it differs; status, stop reason and timestamps take no part |
| WD17 | No provider | `create` and `lookup` refuse rather than answering with an empty store |
| WD25/WD26 | Bundle round trip | A descriptor closed over no bundle writes no `components` member; a bundled one round-trips a sorted five-entry array unchanged |
| WD27 | Bundle hashes | A source hash is held to the length and case the descriptor's own object format requires |
| WD28/WD29 | Canonical bundle | Sorted by name, one entry per name, non-empty; each entry closed and naming a repository-relative POSIX Markdown path |
| WD30 | Retained descriptors still read | A descriptor stored before the member existed parses, means "closed over no components", and serializes back byte for byte; a written member naming no bundle is refused |
| WD31 | No echo | A refusal never quotes a component's name, path or hash |
| WD32/WD33/WD34/WD35 | Bundle identity | The same bundle is the same run; a changed name, path, hash or set conflicts as `definition`; a run closed over a bundle is never one closed over none; what a run accumulates still takes no part |

## Tier WS — Retained workflow runs

Runs against the production Deno adapter, on real files. Defined in
[Workflow runs](workflow-spec.md) §9.

| # | Test | Verify |
|---|------|--------|
| WS1 | One file, no registry | A run is one file named for its ID, and nothing else appears |
| WS2/WS3 | Compatible create | Creating an id twice addresses one run; props compare as values, not text |
| WS4/WS5 | Conflict | Every immutable field refuses a different value, naming the field and never the value |
| WS6 | Missing lookup | Creates no file |
| WS7 | Collision | A database holding another run is refused rather than adopted |
| WS8/WS9 | Unusable request | An unparseable request, and a storage root that is not absolute, are refused before anything is opened |
| WS8b/WS8c | Fabricated input | A request that is not an object, an undeclared member, and a run id that is not a usable id all answer rather than throwing |
| WS10–WS12 | Status and stop reason | All six statuses survive with their reasons; a journal reason names an event the run holds, and one that does not is refused; a reason is parsed on the way in |
| WS13/WS14 | Document executions | Start and every resume get a record; an execution finishes once |
| WS15–WS15c | Retrieval metadata | Replaceable and clearable without touching identity; two handles neither lose each other's revision nor carry one past a clear |
| WS16/WS17 | Restart | Identity, state, retrieval and executions restore; an unfinished execution stays unfinished |
| WS18 | Closed handle | Answers with a failure and reopens nothing |
| WS19–WS21 | Not our database | A foreign application ID, non-SQLite bytes, and older and newer schema versions are refused and left unchanged |
| WS21b | Not pristine | A file carrying a version, or somebody else's tables, is not initialized into |
| WS22 | Not shaped like version 1 | A missing table, a missing singleton row, a dropped constraint, an extra table and an extra view are each damage |
| WS23–WS26 | Values a record cannot use | A descriptor that describes nothing, an empty identity or base, a timestamp that is not an instant or names a day that never happened, a stored stop time, an empty journal identity, and props that are not an object are refused without quoting what they held |
| WS24d | A number too large to hold | A 64-bit stored value reaches a parser instead of escaping as an error quoting it |
| WS27 | Damage | A scribbled page is reported as damage, and the file stays where it is |
| WS33a–WS33c | Version 1 amended for answers | Version 1 declares the retained answer table and creates it empty; the shape before it is refused unchanged as an incomplete pre-release; an answer table rebuilt without its constraints is damage rather than a row to read |

## Tier WJ — The retained journal and caller-owned transactions

Defined in [Workflow runs](workflow-spec.md) §9.5–§9.6.

| # | Test | Verify |
|---|------|--------|
| WJ1/WJ2 | Order and representation | Events replay in append order, stored as the protocol wrote them |
| WJ3 | Stable identity | An event keeps its opaque ID across reads and across processes |
| WJ4 | Unreadable row | A row that is not an event is refused rather than replayed |
| WJ5–WJ5b | Filtering order | A gate that rejects leaves no row, through the standalone journal and through a transaction's |
| WJ5c/WJ5d | Insertion failure | A real SQLite refusal leaves no partial event, and an append it had already accepted in the same transaction goes away with it |
| WJ6/WJ6b | Cancelled filtering | A gate cancelled mid-scan leaves no row, through the standalone journal and through a transaction's |
| WJ7/WJ8/WJ9 | Transaction outcome | A completed body publishes; a failed or cancelled one publishes nothing and leaves the handle usable |
| WJ10/WJ11 | Nesting | A transaction inside a transaction, and an ordinary operation inside a body, are refused rather than deadlocked |
| WJ12 | Escaped handle | A transaction handle kept past its body appends nothing |
| WJ13/WJ14 | Teardown | Cleanup belonging to work the body started is inside the transaction when it commits, and rolls back with it when it fails |
| WJ15–WJ15c | Savepoint and nesting | Nested work rolls back inside a transaction that still commits; a savepoint outside any transaction is refused; a transaction on another run does not hide the one already held |
| WJ16/WJ17 | No accidental enlistment | An unrelated append waits for an open transaction, and neither joins it nor is rolled back with it |
| WJ18/WJ19 | Serialization | Operations never overlap; one cancelled while queued never reaches the database |
| WJ20/WJ21 | Two handles, one run | A second handle waits without stopping the host, and its work is not enlisted in the first's transaction |
| WJ22/WJ23 | Concurrent creation | Compatible callers converge on one run; conflicting ones produce one winner and one conflict |
| WJ24 | Two processes | Two real processes racing to create one run leave one winner and one conflict |
| WJ25 | A second process | Restores the run, preserves journal order and identity, and performs no recorded operation again |
| WJ26 | Exact routed publication | The existing secret gate completes before one exact active token delegates the already-filtered event to `transaction.journal` |
| WJ27 | Routed gate refusal | Gate rejection and cancellation reach no routed insertion |
| WJ28 | Invalid route | Missing, fabricated, foreign and cross-run routes are refused before insertion |
| WJ29/WJ30 | Expired route | Completed, closed, stale-generation and escaped routes cannot bind or append |
| WJ31 | No ambient enlistment | An unrelated concurrent append does not inherit a publication-local route and survives the routed transaction's rollback |
| WJ32 | Nested run routes | A route for another WorkflowRun delegates to the enclosing run's destination instead of hiding it, even under a colliding loaded-copy handler |
| WJ33 | Replay stays ordinary | `readAll()` never enlists and never invokes a secret gate |
| WJ34 | Terminal ordinary destination | A same-named enclosing handler cannot suppress an unbound ordinary append ahead of the provider-owned terminal destination |
| WJ35 | Terminal routed destination | A same-named enclosing handler cannot suppress a routed append or bypass provider-owned exact-token validation |

## Tier WAC — Atomic provider-level Workspace coordination

Defined in [Workflow runs](workflow-spec.md) §9.5–§9.6 and [Workflow
workspaces](workflow-workspace-spec.md) §13.

| # | Test | Verify |
|---|------|--------|
| WAC1 | Atomic success | A real DOFS mutation, immutable root, current-root pointer and filtered Yield remain invisible until their one caller-owned transaction commits; the next serialized turn sees both state and event |
| WAC2 | Supported topology | Write, overwrite, delete, rename, directory, mode, symlink and hardlink operations pass through the adapter-private proof operation |
| WAC3 | Known operation failure | A documented filesystem refusal rolls back its mutation savepoint and commits one failed Yield against the previous root |
| WAC4 | Backing insertion failure | A real journal refusal rolls back mutation, root, pointer and event, activates the exact `DurablePersistenceError`, and fences later work |
| WAC5 | Secret-filter refusal | The existing gate runs before routed insertion; rejection rolls back the outer transaction and activates no compensating event |
| WAC6 | Cancellation | Cancellation before mutation, during mutation and during child teardown publishes no state or event |
| WAC7 | Infrastructure fail-stop | A caught provider infrastructure failure retains identity, rolls back everything and prevents later Workspace and ordinary durable execution |
| WAC8 | Concurrency isolation | A second same-run handle waits cooperatively without enlisting while a different run remains usable inside the outer transaction scope |
| WAC9 | Replay | A retained Workspace Yield bypasses the Deno coordinator and mutation completely |
| WAC10 | Effect admission | Exact proof executors work; missing, symbol-forged, foreign, closed and stale handles are refused before savepoint SQL or mutation |
| WAC11 | Journal provenance | The selected raw journal and explicitly preserved trusted wrappers of it, nested, publish and commit; an in-memory stream, another run's journal, copied properties, the former symbol name, a custom look-alike, an ordinary guard and a wrapper another loaded copy tried to prove are refused before savepoint, mutation or publication |
| WAC12 | Post-publication rollback | A transaction-owner failure after the routed append rolls mutation, retained root, pointer and event back and fences later work |
| WAC13 | Pre-commit cancellation | Cancellation after routed publication but before commit retains no mutation, root, pointer, Yield or Close |
| WAC14 | DOFS continuation lifetime | The proof adapter uses only pinned synchronous byte operations; cancellation before a call performs no mutation, cancellation after it rolls back, mutation teardown precedes savepoint rollback, and the connection remains usable |
| WAC15 | Mutation teardown failure | Child-teardown failure rolls the mutation and outer transaction back, activates that infrastructure failure and fences later work |
| WAC16 | Current-root failure | A real current-root update refusal rolls the captured root, live mutation, pointer and event back |
| WAC17 | Existing fail-stop precedence | An already-active `DurablePersistenceError` retains exact identity and prevents Workspace coordination and mutation |
| WAC18 | Savepoint SQL failure | Actual savepoint create, rollback and release refusals poison the coordinated outer transaction and publish nothing |
| WAC19 | Middleware publication isolation | Enclosing default-order Workspace middleware receives only provider selection and cannot replace publication with a no-op; mutation, root, pointer and one filtered Yield still commit together |
| WAC20 | Middleware failure isolation | Enclosing Workspace middleware cannot replace failure activation; provider infrastructure failure rolls back all state, retains exact identity and fences later effects |
| WAC21 | Selection refusal | A substituted or foreign provider selection is rejected before transaction or savepoint work and leaves no mutation, retained root, pointer change, Yield or Close |
| WAC22 | Minimum-priority publication isolation | A minimum-priority same-named handler cannot observe or acknowledge publication; the real mutation, retained root, current pointer and filtered Yield commit together |
| WAC23 | Minimum-priority failure isolation | A minimum-priority same-named handler cannot replace infrastructure-failure activation; the exact first failure rolls back mutation, roots and journal and fences later work |
| WAC24 | Real host crash | A `SIGKILL` while the mutation, immutable root, current-root pointer and routed journal row are written and uncommitted leaves a second connection seeing only the baseline, and a fresh process recovers the baseline filesystem, root, retained counts and journal exactly |
| WAC25 | Committed restart | A second process reopens a run whose Workspace effects committed in a process that has ended, observes the same filesystem, current root, ordered events, event identities and event-to-root associations, and performs no recorded effect again |
| WAC26 | Historical reconstruction | A fresh process selects an older event's root through the adapter-private materializer, invalidates the authoritative negative resolution, rebuilds its exact topology, bytes, modes, hardlinks and symbolic links from that root's retained DOFS content, and resnapshots to the selected identity |
| WAC27 | Storage-view commit | A row written through the mutation's storage view and its filesystem bytes commit together against the root its journal event names ([workspace-effect-transaction.test.ts](tests/workspace-effect-transaction.test.ts)) |
| WAC28 | Storage-view rollback | A refused mutation rolls back its storage-view row and filesystem bytes, retains no new root and records its failed Yield against the baseline root ([workspace-effect-transaction.test.ts](tests/workspace-effect-transaction.test.ts)) |
| WAC29 | Mutation capability lifetime | Storage, filesystem and savepoint capabilities retained by a completed mutation refuse even while its enclosing transaction remains open before commit ([workspace-effect-transaction.test.ts](tests/workspace-effect-transaction.test.ts)) |

## Tier WTX — WorkflowRun savepoints and transaction ownership

Defined in [Workflow runs](workflow-spec.md) §9.6.

| # | Test | Verify |
|---|------|--------|
| WTX1 | Successful operation savepoint | Release follows child teardown and retains the savepoint's work inside the outer transaction |
| WTX2 | Nested and ordinary failure | Each failed savepoint rolls back only its own work, and the outer transaction may continue |
| WTX3 | Cleanup failure | A failure during child teardown rolls back the operation savepoint |
| WTX4 | Cancellation | Cancellation before entry, during mutation and during teardown strands no savepoint |
| WTX5 | Shared allocator | Synchronous DOFS and operation savepoints draw collision-free names from one connection-owned allocator |
| WTX6 | Savepoint SQL failure | Creation, rollback or release failure poisons the outer transaction so it cannot commit |
| WTX7 | Exact active transaction | Handles and tokens authorize work only during their exact active transaction |
| WTX8 | Foreign identity | Foreign, fabricated and cross-run identities are refused before SQL |
| WTX9 | Lease and generation fences | Closed leases and stale connection generations cannot recover private handles |
| WTX10 | Savepoint rollback cache coherence | A failed mutation restores the file and both authoritative caches before the caller continues and commits the outer transaction |

## Tier WRR — Immutable retained Workspace roots

Defined in [Workflow runs](workflow-spec.md) §9.4 and §9.6–§9.7.

| # | Test | Verify |
|---|------|--------|
| WRR1 | Canonical empty root | Fresh complete-v1 storage retains the exact root-only canonical manifest and its content-addressed identity |
| WRR2 | Complete canonical topology | Paths, metadata, symlinks and deterministic hardlinks form canonical bytes; DOFS manifests and blobs are retained exactly without copied file bytes |
| WRR3 | Mutation-derived roots | Create, overwrite, delete, rename, directory, mode, symlink and hardlink changes produce the corresponding immutable roots |
| WRR4 | Historical restoration | An older root restores exact topology and content, resnapshots to its identity and clears authoritative negative caches |
| WRR5 | Restoration rollback | A restoration failure rolls back its savepoint and preserves the prior live frontier and current-root pointer |
| WRR6 | Read-only corruption | Root, reference, content, chunk, topology and live/current corruption is refused without changing the database |
| WRR7 | Bigint-safe corruption | Maximum-width SQLite integers produce a redacted `WorkflowDatabaseCorruptError`, never a raw or value-leaking conversion failure |
| WRR8 | Teardown before validation | Child cleanup finishes before final live/current validation, and a stale capture cannot commit |
| WRR9 | No unsafe garbage collection | The production closure neither exposes nor invokes Cloudflare DOFS garbage collection |
| WRR10/WRR10b | Outer rollback cache coherence | Failure and cancellation after an uncommitted removal and negative lookup roll back and invalidate both authoritative DOFS caches |
| WRR11 | Historical file size | Every historical file entry's declared size agrees with its retained DOFS manifest during read-only recognition |

## Tier RR — Retained workflow-run installation

Defined in [Workflow runs](workflow-spec.md) §3.1.

| # | Test | Verify |
|---|------|--------|
| RR1 | Exact record | The retained run is recorded verbatim; no identifier is allocated and Git is never consulted |
| RR2/RR3 | Restoration | A truncated and a completed journal each restore the retained run without recording it again |
| RR4 | A different run id | Refused as `StaleInputError` naming the field, never either value, and the root document does not expand |
| RR5 | A different bundle or target | Refused on the same terms as RR4, naming `bundleHash` or `targetPath` rather than either value |
| RR6 | A malformed record | Refused rather than coerced, without quoting what the journal held |
| RR7 | An unusable installation | A missing or empty required `runId` or `bundleHash` is refused before any document executes |
| RR8 | A completed journal recording no run, or more than one | A terminal result whose journal holds no successful `workflow_run` record, holds one that failed, or holds two is refused before the recorded root result is handed back, and without appending anything |
| RR9 | A completed journal recording another run | A completed journal whose record names a different run, or holds a value that does not read as a run at all, is refused on the same terms as a truncated one |
| RR10 | Suppressed guard policy | A completed run-a journal resumed as run-b is refused beneath a `ReplayGuard` that answers check, admit or decide without delegating — nothing expands, nothing is emitted, nothing is appended |
| RR11 | A guard from another loaded copy | The same, beneath a suppressing handler installed through an independently constructed descriptor of the guard's stable name |
| RR12 | Valid replay under the same suppression | A completed journal that does agree still returns its recorded result with zero live execution |
| RR13 | Policy still composes | A public guard observes the admitted history, and one that rejects it still refuses |
| RR14 | Non-canonical records | A same-typed Yield under another name, under a child coroutine, or holding a value with an extra member establishes nothing, and none of what it held is quoted back |
| RR15 | Failed establishment in a truncated history | A recorded `workflow_run` failure fails closed rather than replaying its planted text for a run storage already describes |
| RR16 | What a refusal retains | Inspecting the whole error object — not only its message — finds no immutable run-identity values or planted description members; historical `base` and `pinnedCommit` input is not reintroduced as run identity |
| RR17 | Suppressed or reordered `Execution` policy | A handler that hands the durable run a different stream — the package's own descriptor or one built elsewhere, registered before or after the workflow installation — cannot make another run's journal replay |
| RR18 | One retained snapshot | A journal whose recorded value shifts between reads is settled once: identity admission, guard observation and replay are handed the same objects, and the second answer is never reached |
| RR20 | A hostile recorded value | A value whose `ownKeys`, `getOwnPropertyDescriptor` or getter refuses, and one whose classification refuses, each become the same fixed refusal — nothing reused, executed, emitted or appended, and the whole error object carries none of the planted text |
| RR21 | A duplicate canonical record | Two entries under the canonical run identity are refused in every settlement combination — successful+successful, successful+failed, failed+successful, failed+failed — because the record is written once and a second entry describes a second run however it ended |

## Tier WF — The workflow document filesystem

Defined in [Workflow runs](workflow-spec.md) §10.

| # | Test | Verify |
|---|------|--------|
| WF1 | Public routing | `<File>`, `<Dir>` and `<Glob>` reach the run's logical Workspace, and a host `API.Files` spy installed outside the run observes nothing for any read, write, directory ensure, refusal or search |
| WF2 | Atomic write | File bytes, the current-root pointer and one filtered Yield are all visible to a second connection together, and the newest journal row names the published root |
| WF3 | Recorded read | A read is its own durable effect whose recorded value is the content it read |
| WF4 | Historical read | A read restores its recorded content where the current frontier holds something else |
| WF5 | Create/delete/create | A history built through the provider-private mutation seam replays recorded results in order, performing no mutation and consulting no current file |
| WF6 | Lexical refusal | An empty, absolute or escaping path is refused without an effect being recorded and without a host call |
| WF7 | Rolled-back refusal | A documented refusal publishes a `rolled-back` outcome, leaves the current root unchanged and creates none of the parents the attempt would have needed |
| WF8 | Target refusal | Replacing a directory is refused as `unchanged` before anything is attempted |
| WF9 | Foreign journal | A file effect published into a stream that is not the run's is refused before mutation, leaving the journal and the Workspace as they were |
| WF10 | Denied temporary directory | `<TempDir>` receives the operation-denied infrastructure failure and no host directory |
| WF11 | The search's shape | Sorted, deduplicated, POSIX-relative regular files, on HF3's contract: neither a file symlink nor a directory symlink is a result, and a file reachable through a directory symlink is reported once, by its own path |
| WF12 | Discarded partial mutation | A write that refuses after creating two parent directories leaves neither behind, leaves what the Workspace already held untouched, records the sanitized refusal, and does not stop the next effect from committing |
| WF13 | Unreadable history | A recorded outcome carrying a member its variant does not have, a member of the wrong type, or a phase or reason the operation's vocabulary does not hold, is refused as exactly the cause-free `protocol` provider invariant — nothing the record held is repeated back, and no later file effect is performed |
| WF14 | The transaction filesystem is the provider's | Contextual middleware installed from inside the document — including descriptors rebuilt for every name a filesystem seam has used — neither observes nor replaces the filesystem a Workspace transaction hands its body |
| WF15 | Atomic deletion | `<File.Delete>` removes one file and records one `delete` effect whose outcome is `{ kind: "deleted" }`; the current root, the newest journal row's root and the published effect agree, and a neighbouring file is untouched |
| WF16 | Deleting nothing | Two deletions of a path that names nothing both record the same successful outcome, and the run's committed root is the one it started with |
| WF17 | Logical links | A link to a file and a link to a directory are each removed as the link, and what either named is still there |
| WF18 | Every directory | An empty directory and a full one are both refused at the target phase, with no removal performed and the committed root unchanged — the row that discriminates the pinned filesystem, whose nonrecursive `rm` removes an empty directory |
| WF19 | Paths that name nothing removable | An empty path is refused by prop validation before the component runs; an absolute path and a `..` escape are refused lexically with no effect recorded; a parent link whose target leaves the Workspace root is refused at resolution and publishes that refusal against the unchanged root. None performs a removal |
| WF20 | Rollback after the removal | An infrastructure failure between the removal and publication rolls the outer transaction back: the file, the committed root and the committed effect history are all the ones the run started with |
| WF21 | Completed replay | A completed deletion restores its outcome without a second low-level removal, even where the path was privately recreated afterwards, and appends nothing |
| WF22 | Cancelled deletion | A halt between the removal and the commit publishes no outcome and moves no root; the continuation, which has no record of it, performs and records the deletion exactly once |
| WF23 | Atomic directory ensure | A recursive creation, its one `workspace_file` outcome and the resulting current Workspace root become visible together; content begins only after that commit |
| WF24 | Directory refusal rollback | A target or intermediate non-directory rolls its savepoint back, publishes only the sanitized refusal against the unchanged root and begins no content; neither a partial parent nor host detail survives |
| WF25 | Existing directory and retained root | Ensuring an existing populated directory preserves its contents and commits a successful effect whose resulting root is the run's authoritative current root |
| WF26 | Directory replay and cancellation | Completed replay restores the recorded success and retained root without creating again; cancellation before commit publishes no effect or root, while cancellation of later content leaves the committed directory and restores the enclosing cwd |
| WF27 | A denied write | The live performer publishes the ordinary sanitized `permission-denied` refusal in the phase it stopped at, the current root and the Workspace are the ones it started with, and a read in the same run is still permitted — the class each operation asked for is what decided it |
| WF28 | A completed effect under a narrower policy | Replay restores the recorded outcome, asks no permission at all and enters no performer, and appends no journal event |
| WF29 | Unrecorded work | After an interrupted run, the continuation's one unrecorded write asks current policy and is refused, while the recorded write ahead of it neither asks nor reaches the filesystem |

## Tier WFC — Starting and resuming a run

Defined in [Workflow workspaces](workflow-workspace-spec.md) §3.

| # | Test | Verify |
|---|------|--------|
| WFC1 | Two starts | Two starts without an ID report two different run ids and both complete |
| WFC2 | Reuse | A compatible reuse of an explicit id addresses the same run; an incompatible one is refused, publishes no status and leaves the stored run as it was |
| WFC3 | Properties | Root props are validated against the definition's own schema before a run exists |
| WFC4 | Pinned bytes | An uncommitted working-tree edit does not reach the run: the committed document executes |
| WFC5 | Resume | A resume names only a run and finds its definition through retained metadata |
| WFC6 | Failure | A failing document exits 1 and retains `failed`; a compatible reuse replays that failure. The component search path is empty, so a component beside the definition never resolves |
| WFC7 | Storage | A missing run and an unreadable database are reported without a status line, and the database is left byte-identical |
| WFC12 | Leading dash | A definition path and a run id may begin with a dash |
| WFC13 | Answer | A missing run is named by the refusal |
| WFC9 | Definition | A non-Markdown root and a path outside the repository fail before a run id is reported |
| WFC10 | `xmd run` | Ordinary `xmd run` is unchanged and still writes into the caller's own filesystem |
| WFC14 | Bundled stages | A root declaring five components reaches each of them, and a nested one, from the commit — while every checkout copy says something else |
| WFC15/WFC16 | Establishment | A declared component the commit does not hold, one that is not Markdown the engine can read, and one that names a directory each refuse before a run id is reported |
| WFC17 | Bundle reuse | A compatible reuse addresses the same run; a committed change to one component refuses as `definition`, publishes no status, exposes no source or path, and leaves the history byte-identical |
| WFC18 | Resume from the tree | A resume reaches every stage after the root and every component are deleted from the checkout |
| WFC19 | Unreachable bundle | A resume whose retained repository is gone is refused, publishes no status, and leaves the lifecycle records exactly as they were |

## Tier WLI — Immutable lifecycle inspection

Defined in [Workflow workspaces](workflow-workspace-spec.md) §4. Runs against
the production Deno adapter, on real run files.

| # | Test | Verify |
|---|------|--------|
| WLI1 | One snapshot, one moment | The record, executions, journal frontier and current Workspace root are read together, so no two of them describe different commits |
| WLI2 | An absent run | Reported as absent, and no database is created by having looked |
| WLI3 | Reading changes nothing | `status`, `list` and `history` leave every byte, row and file mode as they found them |
| WLI4 | List order and namespace | Newest update first, and only the `<hash>.sqlite` namespace is enumerated |
| WLI5/WLI5b/WLI5c | One bad candidate fails the list | A foreign candidate, a healthy database at another run's name, and a retained id no reader can see each fail the whole request rather than returning the healthy subset |
| WLI6 | History is what was retained | Every event with its exact id, Workspace root and authored source |
| WLI7 | An unparseable source | A present source position that does not parse makes that entry unreadable rather than the run |
| WLI8 | Inspection reaches nothing | A partial run is inspected without reaching storage, Git or the journal |
| WLI9 | Ids are not patterns | An id holding `*` or `?` addresses exactly its own run |
| WLI10 | A crashed run reports its committed state | A run whose host was killed mid-transaction reports the state it committed — not the record change, deletions or insertions that transaction held — and its database and journal are byte-for-byte what the crash left, still refusing a direct read-only reader with `SQLITE_READONLY_ROLLBACK` |
| WLI11 | Discovery is still complete | A healthy run and two crashed ones are listed together in the order the same runs were answered in while all three were readable, which is still newest update first with the run id breaking ties; at most one private copy exists at a time |
| WLI12 | The pair is copied under coordination | A real second process opening the same database through the production registry cannot finish its first read while inspection holds coordination with the pair copied; and an owner that recovers the source first is read as an ordinary run, with nothing copied |
| WLI13 | Recognition survives recovery | Four crashed candidates — an undeclared schema object, a run under another run's name, a retained row that is not the timestamp its column claims, and a current Workspace root the run does not retain — each answer after recovery with the identical refusal, class and message the same damage produces while the candidate is still readable; none is folded into the recovery refusal, none quotes a retained value or the removed copy, and each still fails the whole list |
| WLI14 | Only the exact condition recovers | `SQLITE_READONLY_ROLLBACK` alone enters recovery; the primary readonly code and every other extended readonly code — including ones carrying the identical message — do not |
| WLI15 | A recovery that cannot finish | A sidecar that cannot be opened, a scratch directory gone before the copy, and a copy that is not a database each refuse with the typed inspection-recovery error, an undefined `scratchPath`, no residue, no SQLite wording and no cause, and fail a list whole. Cancellation with successful cleanup stays Effection control flow and leaves no copy. A real removal refusal is the authoritative outcome however the call is ending — answered, cancelled before the answer, or cancelled after it while the removal itself is suspended — carrying the retained database and the directory that remains, which is really there. Every branch leaves the retained pair byte-identical and still hot |
| WLI17 | An open connection owns the pair | A write-capable connection opened while the run was healthy keeps the pair when a later crash leaves a hot journal: inspection creates no copy and the journal survives untouched while that connection is open, and only closing it lets inspection recover a copy and answer |
| WLI16 | The common path costs nothing, and recovery buys no ownership | A clean run is read directly, creating no private copy, no coordination sidecar and no recovery step. A crashed one recovers under refusing storage and Git probes without reaching either, takes no executor-lock sidecar, receives nothing from recovery coordination, and leaves the retained pair byte-identical |

## Tier WFI — What a run hands to canonical core

| # | Test | Verify |
|---|------|--------|
| WFI1 | One installation, one execution | A run reaches core as exactly one `ExecutionInstallation` carrying its retained-run admission and its `prepare` hook, through exactly one execution — not an `executeInstalled()` followed by an `execute()` |
| WFI2 | Completed replay attaches nothing | A live pass attaches the run's Workspace; a completed replay of the same journal attaches none |
| WFI3 | Terminal resume refusal | A `failed` or `cancelled` run refuses `resume`, and the substituted Git Api — which records every operation — is never invoked: no definition is retrieved, no Workspace attached, no executor run, no status line published, and status, stop reason, definition, props, retrieval metadata, every document-execution record and every journal entry under its own id remain structurally unchanged |
| WFI4 | Admission controls | `completed` and `interrupted` runs are both admitted and both reach the executor; only the completed one is spared a Workspace |
| WFI5 | Normal lifecycle-storage refusal | A refused completion record stops the run-state write from being attempted; a refused run-state write after a successful record keeps that failure; captured stderr carries no `workflow status:` line and does carry the refusal; both fail the request, and neither is relabelled `interrupted` |
| WFI6 | Interruption lifecycle-storage refusal | Halting a live document at a barrier reaches the real interruption finalizer: a refused completion record attempts only `finish:interrupted`, a refused run state attempts both in order, neither publishes `workflow status: interrupted`, and the first refusal is reported |

## Tier WFH — Unsupported hosts

| # | Test | Verify |
|---|------|--------|
| WFH1/WFH3 | Unsupported host | A host without a run store refuses `start` and `resume`, reports no run id or status, and creates no run store |
| WFH4 | Unsupported delivery | The same host refuses `answer`, writes no delivery line and creates no run store |

## Tier WGP — Workflow Git push reconciliation

Defined in [Workflow workspaces](workflow-workspace-spec.md) §7.4, §9 and
§10.2. Runs the real component against a real run database, a real local bare
remote and a real `git`.

| # | Test | Verify |
|---|------|--------|
| WGP1 | An ordinary advance | A branch published, worked on with at least one unpushed commit in between, and published again: the remote advances from the first commit to the second, and the run holds two successful Push records |
| WGP2 | What the advance retains | That second record retains the predecessor, `relation: "ancestor"`, the published commit as its observation and result, and the decision `performed` |
| WGP3 | Divergence | A destination holding a commit this one does not contain conflicts with both commits readable in the authenticated source, the ancestry question is asked and answered, and the destination ref does not move |
| WGP4 | What cannot be proved | A destination naming a commit the authenticated source cannot read conflicts without fetching it and without asking about its ancestry; an ancestry proof that answers neither ancestry nor divergence is a boundary failure that publishes no outcome and moves nothing |
| WGP5 | Preserved classifications | An unreachable observation is still temporary unavailability and an undecidable one is still ambiguity, and neither performs |
| WGP6 | An uncertain completion | A push that lands while reporting failure earns exactly one more observation, is accepted only because the destination equals the commit, and mutates the remote no further; a killed process's publication is adopted by the next execution |
| WGP7 | What an advance never does | No force, force-with-lease, upstream establishment, reset, merge, rebase, fetch, checkout mutation or second push attempt, in the command trace or the retained checkout configuration |
| WGP8 | Pull-request evidence | A numbered `<PullRequest>` update accepts this iteration's Push record even after an earlier publication of the same branch; the run's last relevant publication decides, so a history holding only an earlier one, and one whose last record names another commit, are both conflicting without the Git host being contacted |
| WGP9 | Compatibility | An `ancestor`/`performed` record and the two shapes written before relations existed all replay without reaching `init`, `ls-remote`, `merge-base`, `fetch` or `push`; a relation beside a proven absence, an unknown relation, an undeclared pre-state member, an adoption carrying a relation and a performance over an unattested predecessor each fail the replay closed |
| WGP10 | Resuming a branch published twice | A run that publishes A, commits B and publishes B resumes after only its root `Close` is removed: both Push records restore in order with their own source commits, the run stays at B, and no `init`, `ls-remote`, `merge-base`, `fetch` or `push` runs — each completed Push names its request from the Workspace root its own journal event was appended against, and reading that root publishes nothing and moves no frontier |
| WGP11 | Equality is never an attested advance | A record pairing `performed` with `{ remoteCommit: <the commit it published>, relation: "ancestor" }` is unreadable, directly and through a replay, while the adoption it would have to have been still reads |

## Tier WAD — Delivering an answer to a durable wait

Defined in [Workflow workspaces](workflow-workspace-spec.md) §3.5. Runs
against the production Deno adapter, on real run files.

| # | Test | Verify |
|---|------|--------|
| WAD1 | Correlation | A value is retained only for the exact wait it names; a wait this run is not at, and a run that holds no such wait, are refused with nothing written |
| WAD2 | The retained schema judges | Every value the response schema refuses is refused before persistence, and a value it describes still goes in afterwards |
| WAD3 | The secret gate | A credential-shaped answer is refused with neither the value nor the match in the diagnostic; `secretDetection={false}` retains the same value |
| WAD4 | Delivery is not execution | Status, stop reason, document-execution records and retained history are byte-for-byte what the suspension left |
| WAD5 | No executor lock | A delivery succeeds while a live workflow executor holds the run's lock |
| WAD6/WAD7/WAD8 | Refusals | A duplicate, an answer already spent, a completed run, a cancelled run and a run nothing is stored for are each refused, and none of them writes |
| WAD9 | The resume spends it | One `suspension_answer` event naming the wait, the pending state consumed, and `suspendFor()` returning the delivered value |
| WAD10 | Replay | A later resume restores the answer from its retained event, reaching no live controller, publishing no second event and consuming nothing again |
| WAD11/WAD12 | One transaction | A journal insertion that fails, and a consumption that fails, each leave the answer pending and no answer event; the next resume publishes exactly one |

## Tier WSL — Retained workflow Agent sessions

The acceptance and promotion rows cover adapters declaring strong first-turn
acceptance. Standard ACP creation instead retains `acpx.acpSessionId` when no
native assertion exists, commits the mapping before events and reopens only
through supported loading. A changed assertion kind refuses. An ACP loading
target supplies no native handoff or stronger acceptance proof.

SI3-SI4 retain public confirmation through transport close and failed or
interrupted turns. Strong first attempts without acceptance expose no pair or
started event. Publication follows the asserting save and required host mapping;
a refused mapping admits no new public association. Explicit supported loading
continues the exact pair or refuses without replacement; metadata changes none
of those decisions.

Defined in [Workflow workspaces](workflow-workspace-spec.md) §8.5.

| # | Test | Verify |
|---|------|--------|
| WSL1 | The key | The mapping key is the engine-derived Session expansion identity alone; provider and agent command change it not at all |
| WSL2 | Creation | A session is created only when neither the mapping nor the provider holds anything. A provider record held for a first turn nobody accepted holds nothing: it is occupancy, so this still answers "create" |
| WSL3 | The pre-commit window | Exactly one canonical assertion reconciles an interrupted creation; two are ambiguity and refuse. The window opens where the provider's asserting save succeeded and the mapping did not, which is after the backend accepted the first turn rather than after the session was created |
| WSL9 | An unaccepted first turn | A first turn the backend never accepted leaves the construction route standing, the provider record non-asserting, no mapping, and no identity on the `Session` the document holds; the same value retried creates fresh backend state and establishes once |
| WSL10 | Promotion order | The provider's asserting record is saved before the host is asked to retain anything, so an interruption between them leaves exactly one canonical assertion for the next attachment to reconcile and commit |
| WSL4 | Refusals | A missing assertion, a different value, a different kind, a changed agent, a changed provider, a changed policy and more than one assertion each refuse |
| WSL5 | Reattachment | A matching assertion reattaches the retained mapping unchanged |
| WSL6 | The run's transaction | The mapping commits in the run's own transaction and reads back per Session site; a transaction that fails commits none |
| WSL7 | Directories | Owning the sidecar allocates none of it; every attachment gets an empty directory, and neither it nor the host directory outlives the attachment |
| WSL8 | Deletion | Deletion reports and removes both categories, and a live run keeps them |

## Tier WSR — A restart reattaches each Session site

Defined in [Workflow workspaces](workflow-workspace-spec.md) §8.5. Runs a real
document against a real run database.

| # | Test | Verify |
|---|------|--------|
| WSR1 | Restart | After an interruption, two same-named `<Session>` sites hold two committed rows carrying the tagged identities the provider store actually asserted; a new attachment establishes exactly those two sites and leaves both rows unchanged. A row is known committed only once that site's first turn was accepted — a turn being requested proves nothing — so the interruption is taken after each site's events began. Removing the mapping commit fails it |
| WSR2 | Recorded run | A fully recorded run restores both sites without entering the provider at all |
| WSR3 | Claude belongs to the run | A `<Session>` naming `claude` — the agent `xmd run` owns machine-wide — runs under this profile, commits its `acpx.agentSessionId` mapping once its first turn was accepted, and a restart reattaches the same assertion and leaves the row unchanged. Removing the profile's explicit empty capability sets fails it before the agent is contacted |

## Tier WAL — The workflow Agent observation loop

Defined in [Workflow workspaces](workflow-workspace-spec.md) §8.

| # | Test | Verify |
|---|------|--------|
| WAL1 | The loop | Two observations then a proposal across three turns in one provider session, each observation reaching the next turn, with no Workspace or caller path in provider setup |
| WAL2 | Completed replay | The same document over its own journal restores identical output, journals nothing new, and never enters the provider |
| WAL3 | Partial replay | An interrupted run resumes, asks only for the turn it never finished, repeats no committed observation or read, and reattaches the same session |
| WAL4 | Exhaustion | Reaching the authored bound fails at the document's own final gate, with every completed turn and admission retained |
| WAL5 | Inert proposal | A mutation-shaped proposal comes back exactly, is admitted nowhere, and performs no file effect |
| WAL6 | Denied tool | A denied native tool becomes the retained Prompt failure, carrying nothing the request named |
| WAL7 | No Agent | A workflow naming no Agent enters no runtime and allocates no provider-session sidecar |
| WAL8 | ACP-only Claude | The profile states both ordinary-run native capability sets empty, so an agent `xmd run` would own machine-wide is served here over ACP alone. A provider handed a coordinator, a route store and an executable observer under those empty sets reaches none of them for a Claude prompt |
| WAL8 | An observed response reaches the next turn | An admitted `<Fetch>`'s complete retained response — name, status, headers and body — is rendered into the next `<Prompt>` with `<Json>`, and a completed replay restores it without asking the server or the agent again |
| WAL9 | Authored approval | The same proposal under the production profile: the approved branch reaches `<Evaluate allow={["write"]}>`, records one admission naming both write identities and the class, and leaves the change where an ordinary read in the run's Workspace finds it; the refused branch never expands the element, so no admission and no file effect exist |

## Tier WFX — A killed run resumes from its frontier

| # | Test | Verify |
|---|------|--------|
| WFX1 | SIGKILL and resume | A real `SIGKILL` part-way through leaves the run `running` with the effects that committed; the resume replays those exact events by id, performs the rest once each with no duplicate and no gap, advances the current root, and completes |

## Rows beside tiers the language specification owns

The tiers these identifiers continue are defined in the [Executable MDX
specification](../../specs/executable-mdx-spec.md).

| # | Test | Verify |
|---|------|--------|
| FG22 | A workflow run | Retains its process results though it names no journal |
| DLC10 | Fail-closed Workspace | A missing Workspace provider activates fail-stop before execution or publication and persists no Yield or Close |
| DLC11 | Workspace isolation | Replaceable context carries only provider routing; the selected provider directly invokes the credentialed execution-owned capability, while unrelated durable operations stay on the default coordinator |
| DLC12 | Workspace replay | Replayed Workspace operations require no live provider |
| DLC13 | Runtime-neutral boundary | No module of the shared coordination surface names a storage, connection, savepoint or transaction-token type outside its own prose, reads a host global, or loads a module only one host can resolve. Host globals (`process`, `Deno`, `Bun`, `Buffer`, `globalThis`, `navigator`, `__dirname`, `__filename`) are recognized as parsed identifier references, so a word containing one and a property of that name are not crossings, while cross-runtime Web APIs such as `crypto` are never crossings. Module loading is read from parsed syntax — static imports and re-exports, `import type`, type-position `import()`, dynamic `import()`, `import =` and `require()` — with quoted and no-substitution template specifiers decoded, so comments and strings that merely contain import syntax load nothing. A destination the surface computes cannot be shown not to be a host module and is refused. Host schemes (`node:`, `bun:`, `deno:`, `cloudflare:`, `workerd:`), whole path segments naming any runtime this repository builds an entry point for (`deno`, `node`, `bun`, `compiled`, `cloudflare`, `workerd`), vendored sources and host process modules are classified by shape rather than by an enumerated list |
| DLC15 | One-shot Workspace invocation | A provider can use the execution-owned invocation capability only during its original call; retained execution, publication and failure operations are refused after completion |
| DLC16 | Loaded-copy Workspace selection | A provider installed by one physical package copy coordinates one operation created by another copy exactly once without sharing a capability through context or a module registry; substituted selection and retained handles remain fail-closed |
| DLC17 | Forged contextual completion | A same-named invocation middleware that returns a forged successful response reaches no provider, executor or publication; fail-stop prevents Yield and Close persistence and fences later durable work |
| DLC18 | Missing-provider phase refusal | No same-named invocation middleware or execution capability is reached when provider selection is missing |
| DLC19 | Authoritative published result | Middleware that delegates and replaces the returned response cannot replace the exact Result recorded by the execution-owned publication |
| FTW1 | Workflow retention | A killed run holds one committed response, and a resume restores it without asking the server again |
| WFK1 / WFF12 | Workflow fork (§11.4 of [Workflow Workspace](workflow-workspace-spec.md)) | `sleep` is inheritable; a real fork at the recorded wait asking for ten minutes completes inside a one-minute bound with the wait inherited once and the command after it live, a fork after it inherits both, and a fork asking for `0s` is refused at preflight as divergent at the `sleep` event with no run created |
| ORC6f | Workflow atomic ensure | Recursive creation, one durable `workspace_file` success and the resulting Workspace root commit together before content; the root retained by the effect is the authoritative current root |
| ORC6g | Workflow refusal rollback | A target or intermediate non-directory rolls back its mutation savepoint, publishes a sanitized refusal against the unchanged root, creates no partial parent and begins no content |
| ORC6h | Workflow replay and cancellation | Completed replay restores the recorded success and retained root without ensuring again; cancellation before commit publishes neither, while later content cancellation preserves the committed directory and restores cwd |
| ORC20 | Retained workflow regression | Repository and Worktree replay, transactional Git, Push and pull-request history evidence, Issue effects, forks and completed replay keep their records, identities, provider call counts and native-launch refusal unchanged; directory ensure adds only its own `workspace_file` event and resulting retained root |
| WGAC4 | Host-owned roots | The stated ceiling is the run's retained roots and the root it is on, following the run as it moves, in a deterministic order; generated source cannot reach the component even while it is live |
| WGAC14 | The admitted deletion | A write-only fragment holding one self-closing `<File.Delete>` removes the file from the run's own Workspace, read back through the run's own transaction; it performs exactly one further `workspace_file` effect, whose outcome is `{ kind: "deleted" }`; it is retained under `@executablemd/core#File.Delete` in the self-closing form; and it renders no synthetic receipt |
| WGAC16 | Bundled continuation | `<Evaluate>` inside a committed bundled Markdown component, then a parent `<File>` write and the real `<Elicit>` outside it, for a generated read and a generated write alike: the real start suspends holding the exactly ordered `generated_xmd → nested workspace_file → parent workspace_file → suspension_request` subsequence; answer delivery and the completed resume leave the journal counts, that subsequence, the Workspace root-publication count and the authoritative current root unchanged; and the delivered value reaches the document after the wait. `API.Files` component calls are not evidence here — re-expansion legitimately enters that boundary before the durable effect restores |
