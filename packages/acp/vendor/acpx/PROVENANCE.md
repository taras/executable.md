# ACPX vendor provenance

`generated/` is the ACP runtime XMD executes: the runtime closure from npm
`acpx@0.27.0`, with the existing first-turn materialization contract ported to
the released session owner. Strict explicit resume, the environment and
metadata behavior, the atomic session writer and the workflow-role tool deny
list are supplied by the released base.

- Repository: https://github.com/openclaw/acpx
- Release commit: `4799452d51257f6dc1a7cd9ef4e47f3a532735ff`
- Tag: `v0.27.0`
- npm tarball SHA-256: `7d2b21552fe1e23fe291b991d3ef43b9148791bbcd52f72505e025b7599b239a`
- npm integrity: `sha512-CSvn4bXyBrG5YF5ktX5e0uH+eV4n/qZYXv3v67xVkn9EEFkzPFUQcsYkGy5T4BKQxP8jC24J3+VQG75cNW1Yfw==`
- Retrieved: 2026-12-17
- License: MIT, copied as `LICENSE` and in `THIRD_PARTY_NOTICES.md`.

The npm provenance and publish attestation subjects match the tarball SHA-512.
Sigstore verifies the provenance certificate identity as
`https://github.com/openclaw/acpx/.github/workflows/release.yml@refs/tags/v0.27.0`,
issued by `https://token.actions.githubusercontent.com`, verifies the publish
attestation with the registry key, and both npm registry signatures verify. The
SLSA statement names the release commit above, which the tag resolves to. The
release locks `@agentclientprotocol/sdk@2.15.0` and `@openclaw/fs-safe@0.29.0`,
which `packages/acp` pins for this closure. The closure imports the SDK's
`/unstable` entry, the full ACP v1 schema; the wire protocol is ACP v1.

`upstream/` holds the exact published bytes of the thirteen-file runtime
closure: nine JavaScript modules and four declarations. No CLI, flows, source
maps or nested package are carried. `MANIFEST.json` pins every byte and declares
every behavioral difference. `scripts/tests/acpx-vendor.test.ts` verifies it
offline.

## Why the source closure remains

The released `agentProcessEnv` and request-local `_meta` transport are concrete
replacement seams for #566 and #629. They do not replace #648: `promptStarted`
acknowledges a writable transport, not backend acceptance. An unaccepted session
must assert no conversation, and the provider must be able to wait for the
asserting save before committing its host mapping.

The relative runtime import also resolves under the repository's cached-only,
no-node-modules build and release compile. dnt includes it in the npm artifact.
Only `src/acpx-runtime.ts` reaches the closure; its types come from that same
closure. The ordinary published dependency supports independent client probes.

## Retained changes

The table names the condition for retiring each local patch.

| Seam | Counterpart or owner | Remove when |
| --- | --- | --- |
| Materialization | #1709 (#648, #1073); no upstream API | A released API preserves explicit backend acceptance, non-asserting occupancy and the joined asserting-save barrier. |
| `XMD prompt diagnostic:` | openclaw/acpx#1136, proposed in openclaw/acpx#1141 | A release retains the same selected facts on terminal results. |
| `XMD prompt usage:` | #1159; openclaw/acpx#1092 released requestId lookup only | A release exposes the same per-turn identities and selected readings on every ending. |
| `XMD exact-model replay:` | #1709 (#1177) | A release skips an identical resumed model and passes the reconnect regressions. |
| `XMD verified resume:` | openclaw/acpx#1137 | A release enforces a live native identity assertion on exact loads and later reconnects. |
| `XMD retained command:` | #1709, downstream only | XMD finds and reopens retained sessions across command spelling and range changes. |
| `XMD tool activity identity:` | openclaw/acpx#1138, proposed in openclaw/acpx#1139 | A release forwards exact nonempty tool-call IDs. |
| `XMD module origin:` | Downstream only; not reported upstream | A release evaluates from a remote URL and still opens a session. |
| `XMD helper timeout:` | openclaw/acpx#1135, released in 0.27.2 | The pin includes the released helper cleanup fix. |

## Process helper deadlines

The timeout handler in `agent-registry-a37d3da6.js` backports the ACPX 0.27.2
cleanup. When the deadline expires, it attempts to kill the child, destroy its
output streams and unref it. Deno may report `BadResource` from `unref()` when
the handle is already released. The helper rejects with `ETIMEDOUT` and retains
other cleanup failures as the cause. Tier AV exercises the expired deadline
with a released child handle.

## Materialization patch (#648)

The provider requests this barrier for strong-declared adapter construction.
Standard ACP sessions use the released ordinary ensure path; absence of the
private marker alone does not prevent basic streamed interaction.

`ensureSession({ materialization: "first-turn-acceptance" })` persists occupancy:
`sessionMaterialization` says pending and `agentSessionId` is absent. The
released session owner privately holds the provisional identity. Pending records
are never reused, so a retry creates fresh backend state.

The exact update metadata
`{"executablemd.session-materialization/v1":{"state":"accepted"}}` on an ACP
`session_info_update` promotes that record. The runtime consumes this control
update before conversation recording and event publication. No text, status,
terminal response, checkpoint, transport acknowledgement or diagnostic promotes.

Promotion shares the session owner's live-checkpoint exclusion. It saves an
asserting copy first, adopts the identity in memory while still holding that
exclusion, then resolves `turn.materialized`. Finalization joins promotion
before its checkpoint. A failed save leaves memory pending. An ending with no
acceptance rejects the barrier, and the runtime observes that rejection for
consumers that only use `runTurn()`. An already asserting session satisfies the
barrier immediately. The local seam applies to `createAcpRuntime()`, which is
the runtime XMD uses; the released shared/queue runtime is not an XMD provider.

Handle close requests cancellation and joins the existing per-record turn queue
before releasing ownership. The join precedes the manager lock because turn
finalization needs that same lock. Close still attempts resource cleanup when a
turn task fails and reports the failure. Provider teardown therefore includes an
accepted promotion's save and finalization; no identity publishes after it ends.

| Module | Materialization change |
| --- | --- |
| `runtime.js` | Deferred ensure, owner-private provisional identity, consumed acceptance, joined promotion and waitable turn barrier. |
| `queue-owner-runtime-376e499c.js` | `LiveSessionCheckpoint.runMaterializationExclusive()` excludes checkpoint saves during promotion. |
| `persistence-082ee9f8.js` | Read and write the existing `session_materialization` disk marker. |
| `runtime.d.ts`, `session-options-05e7f712.d.ts` | Declare the ensure input, barrier and pending record. |

## Released strict explicit resume (#925)

The released in-process manager's `exactSessionRecordIds` constraint, its idle
admission check, and the `strictResume` flag that both cold reconnect paths
pass through exclude fresh recovery. 0.27.0 extends the unprompted-record
fallback of a same-session load from `-32603` to `-32002`; a strict resume
refuses both, before any `session/new`, settings write or prompt. The
strict-resume cases in `tests/released-runtime.test.ts` exercise the released
implementation. They cover cold prompt and control refusal through aliases and
verified resume after either code, replay of saved settings, the independent
untargeted fallback, a reply-bearing record's refusal, explicit fresh
preparation and admission during active work.

## Built-in session command keys

XMD derives session keys and checks retained workflow placement using the
registry's command string. The `XMD retained command:` patch keeps the ACPX
0.21.1 command spellings and the 0.22.0 adapter ranges for Pi, Codex, Claude,
Kilo Code, Mux and OpenCode in the embedded registry: `npx pi-acp@^0.0.33`,
`npx -y @agentclientprotocol/codex-acp@^1.1.5`,
`npx -y @agentclientprotocol/claude-agent-acp@^0.95.0`,
`npx -y @kilocode/cli acp`, `npx -y mux@^0.28.0 acp` and
`npx -y opencode-ai acp`. The ranges stay in the package metadata as well as the
argv, so installed-package discovery and package-exec fallback name the same
adapter as the retained command, and Codex and Claude still recognize the 0.22.0
stock spelling. The separately installed ACPX CLI uses its own release
defaults. Remove this patch when XMD can find and reopen retained sessions
across changes to those command spellings and ranges.

## Selected Prompt failure facts (#1039)

The released normalizer extracts protocol error code/message and `data.details`,
but the in-process `failRuntimeTurn` projection drops them and normalized origin.
The generated `runtime.js` correction retains origin, numeric code and message,
and an `acp.data` holding only a nonblank string `message` and a string
`details`; `runtime.d.ts` declares those same fields. It preserves an explicit
empty details string and excludes arbitrary raw `acp.data`, including nested
members. The selection and its nested shape are ported from
[upstream PR #1141](https://github.com/openclaw/acpx/pull/1141) at
`4eda2864b9529b8be3073164adf44255fef22bff`, which is under review. The provider,
not the runtime, flattens `data.message` into the saved diagnostic's `reason`
beside `details`.

The uniquely named `XMD prompt diagnostic:` seam bounds this correction in Tier AV.
Real adapter-child failures pass through this runtime into production Prompt
publication and cold REPL Journal queries of `promptError`.

Other arbitrary adapter data remains unavailable through this selected result.
This correction establishes no cause for the historical `Internal error` incident,
and neither origin nor a retryable hint establishes acceptance or permits resend.
Remove the correction only when a published runtime retains the same selected facts,
including the #1141 `acp.data` selection or an equivalent agreed upstream contract,
and passes those deterministic consumers and offline vendor verification. If
upstream settles a different shape, revise this correction and the provider
translation together.

## Selected Prompt usage (#1159)

The released runtime records a response's `usage` into the session's saved
conversation and files it under the turn's `requestId`, which is also the
user-message ID `recordPromptSubmission` saves. It returns only the stop reason
and `_meta`; a failed or finalization-failed result keeps neither, and no result
carries quota counters or a source `null`.

The generated correction, bounded by the uniquely named `XMD prompt usage:` seam,
attaches one `usage` member to every terminal result: the recorded
`promptMessageId`, its owning `acpxRecordId`, the ACP `sessionId` the turn was
prompted in, the response's selected token counters and the selected
`_meta.quota` `token_count`/`model_usage` counters. Only finite nonnegative
numbers under their original names cross; `null` stays `null`, and a missing or
malformed value stays absent. Timeout-drain recovery carries the recovered
response's own usage, and a failed finalization keeps the readings already
observed. `runPromptTurn` in `queue-owner-runtime-376e499c.js` hands the
response's `usage` to the runtime for that selection; `runtime.d.ts` declares
the member. Persisted session state, reducer behavior and the user-message
identity ACPX saves are unchanged.

Remove the correction only when a published runtime exposes the same per-turn
identities and selected readings on every ending and passes the same
deterministic consumers and offline vendor verification.

## Exact-model replay (#1177)

On reconnect, `replayDesiredModel` re-applied the saved model selection whenever
the resumed session advertised models, even when the session already reported
that model. The `XMD exact-model replay:` seam returns the existing no-replay
result for a resumed session whose freshly reported `currentModelId` is
exactly the saved desired id, after the existing support validation and before
any write. Equality with a resolved alias counterpart does not qualify, and a
fresh replacement session replays as before. A different id keeps the existing
write, acknowledgement, record update and failure path; mode and other
config-option replay are unchanged.

Remove this seam only when a published runtime supplies an equal-model replay
skip that passes the same reconnect regressions
(`packages/acp/tests/claude-reconnect.test.ts`) and offline vendor
verification.

## Verified resume after a Codex executable change (#891)

A retained ACPX record can satisfy an ordinary ensure without opening a client.
When a held Codex conversation uses a different executable, XMD supplies the
expected native identity alongside its existing exact ACP loading target. The
in-process runtime loads the saved record through the current client and checks
the live response before replaying preferences or exposing a handle. It keeps
that check for any cold reconnect by the same runtime. The check precedes the
released identity reconciliation, so the identity the released reconnect
assigns after replaying preferences is always the validated one. The expected
identity is never written to the record as a new field. The shared runtime
refuses this input before work because its ensure cannot make that guarantee.

The `XMD verified resume:` seam stays until ACPX can enforce a live native
identity assertion on an exact retained load, including later reconnects.

## Released environment seam (#566)

The released runtime snapshots `agentProcessEnv`, delivers it to every child and
never persists it or mutates the parent. No local environment patch remains.
Released protected authentication values outrank both session and transient
overlays; the executable binding key `CLAUDE_CODE_EXECUTABLE` is not an
authentication key and still outranks a session value. Real-child controls
verify that binding, authentication precedence, construction-time snapshot,
sibling isolation, absence and non-retention.

## Released metadata seam (#629)

The released runtime carries the exact response's own `_meta`, including a
response recovered during timeout drain. It never invents metadata from session
updates. No local metadata transport or cancellation-filter patch remains.
Released cancelled results may carry their response metadata. XMD preserves its
checkpoint boundary explicitly in `src/checkpoint.ts` and `src/events.ts`: a
cancelled or failed terminal never acquires a checkpoint, whatever raw metadata
the runtime returned. A deadline without a response fails rather than
reconstructing a success from session updates.

## Session writer (#933)

The released store publishes from private staged temporary files. The
deterministic same-millisecond overlapping-rename witness fails with ENOENT on
the old writer and passes on this writer, preserving the second publication.
Injected I/O failures still fail. This establishes the demonstrated collision
defect, not the cause of the historical live incident. No writer patch is added.

## Tool activity identity (#1500)

The tool event parser forwards nonempty string IDs without trimming for both
`tool_call` and `tool_call_update`. Direct and queue-backed turns share this
parser. The ACP provider validates the exact ID when it produces live Prompt
activity or remembers an XMD notice presentation. Permission callbacks keep
their existing path. The wire regression in `prompt-usage.test.ts` covers
same-call updates, distinct IDs that trim alike, and an ordinary call whose
trimmed ID collides with an XMD notice. The released parser still trims, as
proposed upstream in [openclaw/acpx#1139](https://github.com/openclaw/acpx/pull/1139)
for [openclaw/acpx#1138](https://github.com/openclaw/acpx/issues/1138).

## Module origin

JSR serves `@executablemd/acp` as remote modules. The released
`queue-owner-runtime-376e499c.js` takes its own file path while it is evaluated,
so importing the package from a remote URL threw. That path has one use: it is
where the search for a `package.json` version starts, and the version is what the
client calls itself in ACP `initialize`. It is never a process argument.

The `XMD module origin:` seam takes the path when the version is first asked for.
A file searches the same directories and reports the same version as before. A
remote module has no directories to search and reports the released fallback,
`0.0.0-unknown`. An `acpx` version in the npm package environment still wins in
both.

Two other uses need no change. `defaultResolvePackageRoot` in
`agent-registry-a37d3da6.js` looks for an installed adapter beside the module; its
caller already treats a failure as "not installed" and goes on to package exec.
`runtime.js` resolves the ACPX CLI to start a queue owner, but only in the shared
runtime, which is not an XMD provider.

`packages/workflow/tests/host/remote-origin.test.ts` opens a session from a remote
origin, and `released-runtime.test.ts` holds the version a file reports.

## Released workflow-role tool controls (#1243)

Released ACPX ([openclaw/acpx#1012](https://github.com/openclaw/acpx/pull/1012),
since 0.25.0) forwards `sessionOptions.disallowedTools` to Claude's SDK option
on new, loaded and resumed sessions and retains it as `disallowed_tools` beside
the session environment. Normalization, record readback, queue requests and
queue-owner startup keep that field, so a cold reconnect reapplies it without
the caller supplying it again. No local deny-list patch remains. The
`claude-workflow-role` CLI profile selects these options for workflow roles.
Ordinary interactive sessions retain their original defaults.

## Packaging adaptations and maintenance

Sibling declaration imports name their colocated `.d.ts` files; source-map
references are removed; every generated file ends in a newline. Undoing those
adaptations reproduces every otherwise unpatched upstream file exactly.

Refresh only from an exact integrity-verified npm artifact. Copy its transitive
runtime closure into `upstream/`, apply the declared local changes to
`generated/`, refresh the manifest and run Tier AV plus the behavioral tiers.
Keep the materialization patch and packaging exceptions until a released API
preserves explicit backend acceptance, non-asserting occupancy and the joined
asserting-save barrier. Released seams never authorize deleting that contract
or the complete vendor directory.
