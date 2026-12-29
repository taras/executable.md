# ACPX vendor provenance

`generated/` is the ACP runtime XMD executes: the runtime closure from npm
`acpx@0.27.4`, with the existing first-turn materialization contract ported to
the released session owner. Strict explicit resume, the environment and
metadata behavior, the atomic session writer and the workflow-role tool deny
list are supplied by the released base.

- Repository: https://github.com/openclaw/acpx
- Release commit: `47803d471b470f25460d1faa12a3d1bcb10dbb5c`
- Tag: `v0.27.4`
- npm tarball SHA-256: `7ed8e462b3515bfefa551d6eaf95a2c58da8b454ec66a902f01d1be273bd7dfd`
- npm integrity: `sha512-nQ6rkhunQaicFc4tK9emAPF8m2zcQKfRw3eFG0HSdlsZB2ZxVM4Yi4Tpcra+J3fCXVLrHI2nPuY86Id4bJEdAg==`
- Retrieved: 2026-12-27
- License: MIT, copied as `LICENSE` and in `THIRD_PARTY_NOTICES.md`.

The npm provenance and publish attestation subjects match the tarball SHA-512.
Sigstore verifies the provenance certificate identity as
`https://github.com/openclaw/acpx/.github/workflows/release.yml@refs/tags/v0.27.4`,
issued by `https://token.actions.githubusercontent.com`, verifies the publish
attestation with the registry key, and both npm registry signatures verify. The
SLSA statement names the release commit above, which the tag resolves to. The
release locks `@agentclientprotocol/sdk@2.15.0` and `@openclaw/fs-safe@0.29.0`,
which `packages/acp` pins for this closure. The closure imports the SDK's
`/unstable` entry, the full ACP v1 schema; the wire protocol is ACP v1.

`upstream/` holds the exact published bytes of the eight-file runtime
closure: four JavaScript modules and four declarations. No CLI, flows or nested
package are carried. `MANIFEST.json` pins every byte and declares every
behavioral difference. `scripts/tests/acpx-vendor.test.ts` verifies it offline.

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

Nine changes to the generated closure remain. #1709 tracks each with its
counterpart and the condition for removing it; the sections below state the
behavior.

| Seam | Counterpart or owner | Remove when |
| --- | --- | --- |
| Materialization | #1709 (#648, #1073); openclaw/acpx#1171 requested an API and was closed as not planned | Acceptance comes from the negotiated ACP v2 prompt receipt, and non-asserting occupancy and the joined asserting save hold without this patch. |
| `XMD prompt usage:` | #1159; openclaw/acpx#1092 released requestId lookup only | A release exposes the same per-turn identities and selected readings on every ending. |
| `XMD exact-model replay:` | #1709 (#1177) | A release skips an identical resumed model and passes the reconnect regressions. |
| `XMD verified resume:` | #1709 (#891); openclaw/acpx#1137 requested it and was closed as not planned | Every adapter that owes a native identity verifies it and refuses the load or resume before acknowledging it, so the released strict resume stops first. |
| `XMD retained command:` | #1709, downstream only | XMD finds and reopens retained sessions across command spelling and range changes. |
| `XMD bridged codex speed:` | #1834, downstream only | A release reads a worker's stated backend and adapter dialect instead of its reported name. |
| `XMD bridged codex permissions:` | #1834, downstream only | A release presents and explains a Codex refusal from the stated dialect instead of the reported name. |
| `XMD bridged claude recognition:` | #1834, downstream only | A release recognizes a worker answering for Claude as the Claude ACP route. |
| `XMD launch tokenizer:` | #1834, downstream only | A release publishes the tokenizer its launcher splits a raw agent command with. |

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

ACPX keeps acceptance out of its v1 surface: `promptStarted` means only that the
transport accepted a write, and the durable handoff belongs to the host and adapter
([openclaw/acpx#1171](https://github.com/openclaw/acpx/issues/1171#issuecomment-8012890135)).

| Module | Materialization change |
| --- | --- |
| `runtime.js` | Deferred ensure, owner-private provisional identity, consumed acceptance, joined promotion and waitable turn barrier. |
| `queue-owner-runtime-516db15c.js` | `LiveSessionCheckpoint.runMaterializationExclusive()` excludes checkpoint saves during promotion; session persistence reads and writes the existing `session_materialization` disk marker. |
| `runtime.d.ts`, `session-options-05e7f712.d.ts` | Declare the ensure input, barrier and pending record. |

### Known acceptance gaps

The runtime consumes the marker ahead of the released session filter and checks only
that a turn is active and still awaiting acceptance. It does not check which session
the marker names, that the prompt was written, or that the turn is still running.
So these markers also promote, against the acceptance contract in
`specs/acp-client-spec.md`:

- one that names another session;
- one for the turn's own session sent before its prompt is written;
- one that arrives while a cold replacement session is being created. The provider's
  admission gate refuses that reconnect, so only a direct runtime caller reaches it;
- one that arrives after the turn ended, while its last save is pending. The barrier
  has already rejected, so the provider refuses the Prompt and maps nothing, yet the
  saved record asserts an identity.

The embedded adapters send the marker only for a turn their backend accepted.
Marker handling is the same as in the 0.27.0 closure, and no refresh since has
repaired these gaps.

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
stock spelling. The released registry also starts a saved `^2.14.1` Codex command
as its own Codex. XMD's registry does not: XMD never saved that command, and would
start it as `^1.1.5`. The separately installed ACPX CLI uses its own release
defaults. Remove this patch when XMD can find and reopen retained sessions
across changes to those command spellings and ranges.

## Released Prompt failure facts (#1039)

A failed turn's result carries the layer that classified the failure and, for an
ACP error, its numeric code, its message and an `acp.data` holding only a
nonblank string `message` and a string `details`, since 0.27.4
([openclaw/acpx#1141](https://github.com/openclaw/acpx/pull/1141) for
[openclaw/acpx#1136](https://github.com/openclaw/acpx/issues/1136)). An explicit
empty details string is kept. Other `acp.data` members, nested ones included,
never leave the runtime. No local diagnostic patch remains.

The provider, not the runtime, flattens `data.message` into the saved
diagnostic's `reason` beside `details`, so diagnostics saved before and after
this release have one shape. Agent screens those strings before saving them. Real
adapter-child failures pass through this runtime into production Prompt
publication and cold REPL Journal queries of `promptError`.

These facts establish no cause for the historical `Internal error` incident, and
neither origin nor a retryable hint establishes acceptance or permits resend.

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
observed. `runPromptTurn` in `queue-owner-runtime-516db15c.js` hands the
response's `usage` to the runtime for that selection; `runtime.d.ts` declares
the member. Persisted session state, reducer behavior and the user-message
identity ACPX saves are unchanged.

Remove the correction only when a published runtime exposes the same per-turn
identities and selected readings on every ending and passes the same
deterministic consumers and offline vendor verification.

## Bridged Codex configuration dialect (#1834)

`codexSpeedForReplay` and `legacyCatalog` decided whether to speak Codex's
fast-mode dialect from the reported `agentInfo.name`, and took the release to
compare against `isToggleRelease` from the reported `agentInfo.version`. An
XMD-owned ACP worker reports its own name, `xmd-acp-bridge`, so under the
released code it gets no Codex handling at all.

What that costs is bounded, and the bound is measured rather than assumed. At
the dialect `@agentclientprotocol/codex-acp@1.8.0` speaks — on and off toggles
and nothing else — deferral, reapplication and acknowledgment of a pending
selection are unaffected, because the toggle-release path returns the saved
options unchanged for every state that adapter can produce. What does change is
the decision `legacyCatalog` makes from the *saved* record. When a session's
last worker was a bridged Codex session whose catalog carried no speed option,
and the next worker is the carried adapter with that option back, the released
code treats the saved side as a non-Codex agent and writes a
`pending_codex_speed` of `selector` that the carried adapter never writes.

That flag is not a deferred selection, and the difference is measured. It
persists: through every turn observed that configures nothing — three
consecutive turns — it stays in the record, and no turn carries a
`serviceTier` because of it. Configuring the speed explicitly is the only thing
observed to resolve it. A genuinely deferred selection behaves as it always
did: a `pending_codex_speed` of `fast-mode` survives the selector's absence, is
reapplied when the selector returns and is cleared on acknowledgment, with no
new configuration. The cost is therefore one durable field that does not match
the adapter the worker replaces, lasting until the speed is next configured.

The `XMD bridged codex speed:` seam reads one explicit statement instead.
`codexConfigDialect` answers with the Codex adapter dialect a set of identity
facts stands for. A worker that reports the adapter's own name keeps the
release it reports, whatever else it says, so a published adapter's precedence
is exactly what it was. Otherwise the `initialize` result's
`_meta["executablemd.acp-bridge/v1"]` answers, and only when it states `backend`
`codex`, an `adapter` named `@agentclientprotocol/codex-acp`, and a version
string `isToggleRelease` can parse. Anything else — another backend, another
adapter, a missing or unparseable version, no statement at all — keeps generic
ACP behavior, so a malformed statement can never select the other dialect and
the bridge name may be shared with a Claude bridge. The dialect carries the
adapter version, which is the only input to `isToggleRelease`; the XMD release
version never reaches it.

The statement is a declared dialect, open to any worker a person has already
configured, and it is never read as proof of which program answered. Nothing
derives a session key, route, launch refusal or usage label from it, and
`isOpenClawAcpAgent`, the CodeBuddy normalizer and the Antigravity check are
untouched. The scope is asserted rather than assumed: a third-party worker that
states the dialect receives this handling and nothing else.

`configForReplay` reads the live `initialize` result and the saved record
through that one reader, because a reopen replays preferences before the record
is refreshed. The result's top-level `_meta` is what persists: the record keeps
it whole as `initialize_meta`, while `agentInfo._meta` is dropped. Each side is
read on its own, so a carried leg followed by a bridged leg and the reverse both
resolve. This statement is a compatibility dialect, not an identity control: a
worker could state it exactly as it could report the Codex name today. Durable
identity and the launch refusal stay with the carried-adapter identity.

A record a bridged session wrote is read by this seam only in a build that
carries it. Reopened by a build without it — any release before the seam ships
— the same record takes the released path and writes that one spurious
`pending_codex_speed` again. No downgrade loses a preference, and the flag
behaves there as it does here: it persists through the observed unchanged
turns, carries no service tier, and is resolved only by configuring the speed.

Remove this seam when a published runtime reads a worker's stated backend and
adapter dialect rather than its reported name, and passes the same configured
session regressions and offline vendor verification.

## Bridged Codex permission presentation (#1834)

`preferCodexPermissionRefusal` and `codexPermissionNotice` decided the same way,
from `agentInfo.name`. The first puts Codex's own `decline` ahead of its other
refusals, so a host that answers with a kind rather than an option refuses
without cancelling the turn; the second explains a refusal that selected
Codex's cancellation option, which can end the turn. A worker answering for
Codex offers exactly those options, so under the released code a refused
request on the mode-resolved path could select the cancelling option, and a
person would see no explanation for the turn ending.

The `XMD bridged codex permissions:` seam reads `codexConfigDialect` — the one
reader the speed seam already uses — instead, so both decisions follow the
stated dialect. The scope is the same declared statement: a published Codex
adapter keeps the handling it had, a worker that states the dialect gets it,
and anything else keeps generic ACP behavior. Nothing else about a request, a
decision, an escalation or a notice changes, and a host that answers with an
exact option id is unaffected either way, because that path never consults the
preference.

Remove this seam when a published runtime presents and explains a Codex
refusal from a worker's stated dialect rather than its reported name, and
passes the same permission regressions and offline vendor verification.

## Bridged Claude recognition (#1834)

`isClaudeAcpCommand` recognized the Claude ACP route by the carried archive's
own path: the `claude-agent-acp` basename, or that name inside an argument. A
copy of XMD that carries no Node runs its own worker for Claude instead, under
the private launch shape `__xmd-acp-bridge claude <identity>`, which names that
archive nowhere. Under the released code that launch is not the Claude route, so
it loses everything the route decides: the session options meta that carries the
setting sources and drops a literal `default` model, the retryable session
creation timeout a slow first Claude session needs, the Windows executable
resolution, and — the one that ends a conversation — the forwarding of a saved
model the agent no longer advertises, so reopening a conversation pinned to a
retired model refuses instead of letting Claude Code decide.

The `XMD bridged claude recognition:` seam also recognizes that exact launch
shape: the private mode token followed by the `claude` provider, which is the
grammar the host writes and nothing else produces. The scope is one predicate,
so every route decision made from it follows, and a command that names neither
the archive nor that shape is unaffected.

Remove this seam when a published runtime recognizes a worker answering for
Claude as the Claude ACP route, and passes the same bridged session regressions
and offline vendor verification.

## Launch tokenizer (#1834)

`resolveAgentCommandParts` splits a raw agent command string with
`splitCommandLine` — the shell grammar, with quotes anywhere in a token and
backslash escapes — and spawns what that produces. The runtime entry publishes
the registry, the runtime and the store, but not that function, so a host that
has to decide something about a launch *before* the runtime acts on it has no
way to read the launch as the launcher will.

XMD has exactly one such decision: a resolved agent command or a retained record
naming this executable's private worker mode is refused rather than started
(`specs/acp-client-spec.md`, §Diagnostic profile). Deciding it from a second,
hand-written split is deciding it from a grammar that can disagree with the one
that spawns: a quoted or escaped character inside the mode argument, or a
program path carrying a space, moves where that split finds the first argument
and moves nothing about the process that would start.

The `XMD launch tokenizer:` seam re-exports upstream's own `splitCommandLine`
from the runtime entry and declares it. It is a re-export and nothing else: the
function is unchanged, `resolveAgentCommandParts` is still its only caller in
this closure, and no runtime behavior, record or wire message differs. The
widened surface is the vendored entry's alone — `@executablemd/acp` names its
exports one by one, so the package's public API is unchanged.

Remove this seam when a published runtime entry exposes the tokenizer its
launcher splits a raw agent command with, and passes offline vendor
verification.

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

ACPX keeps exact resume scoped to the ACP session id
([openclaw/acpx#1137](https://github.com/openclaw/acpx/issues/1137#issuecomment-8012891376)).
Its maintainers direct this guarantee to the adapter, which can refuse a load
before acknowledging it; the released strict resume then stops before replay. The
`XMD verified resume:` seam stays until the adapters XMD runs do that.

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

## Released tool activity identity (#1500)

The released tool event parser forwards nonempty string IDs without trimming for
both `tool_call` and `tool_call_update`, since 0.27.2
([openclaw/acpx#1139](https://github.com/openclaw/acpx/pull/1139) for
[openclaw/acpx#1138](https://github.com/openclaw/acpx/issues/1138)). No local
identity patch remains. Direct and queue-backed turns share this parser. The ACP
provider validates the exact ID when it produces live Prompt activity or
remembers an XMD notice presentation. Permission callbacks keep their existing
path. The wire regression in `prompt-usage.test.ts` covers
same-call updates, distinct IDs that trim alike, and an ordinary call whose
trimmed ID collides with an XMD notice.

## Released session filter

The released runtime records and publishes a `session/update` only for the
session it names, since 0.27.2
([openclaw/acpx#1166](https://github.com/openclaw/acpx/pull/1166)). While a
reconnect is creating a replacement session, updates wait until the answer names
it. Reopened, attached and configured sessions already know their id. The
runtime advertises no `subagents` client capability, and without it the embedded
Codex adapter reports subagent work under the root session.

The embedded Claude adapter names the ACP session in every update it sends,
including compaction and informational notices, local command output, memory
recall and denied-permission activity, tool progress, command-list changes and
mid-turn context readings. The Claude SDK's own session id equals the ACP session
id for created, resumed and attached sessions, which the adapter confirms before
answering. It differs after a person approves a plan with a "clear context"
option, because the adapter then continues the same ACP session in a new Claude
conversation. Version 0.70.0 named that conversation in those secondary updates,
and the released filter dropped them. XMD's adapter recipe carries the upstream
correction, described in `../adapters/PROVENANCE.md`, so the filter now accepts
them.

One clear-context problem remains, and neither the filter nor that correction
changes it. A later load or resume reopens the Claude conversation from before
the approval, so a next Prompt that reopens the session does not continue the
work done after it.

## Released process helper timeout

When a bounded helper process such as `ps` outlives its deadline, the released
`runTimedExecFile` rejects with `ETIMEDOUT` even if the host runtime has already
released the child handle, since 0.27.2
([openclaw/acpx#1135](https://github.com/openclaw/acpx/pull/1135)). Under Deno,
`unref()` on such a handle throws, which previously escaped the timer and left
the caller pending. The in-process client reaches the helper when it reads the
process table to track an adapter's descendants — `ps` on macOS, PowerShell on
Windows — and when it ends a Windows process tree or translates a WSL path. On
Linux it reads `/proc` without this helper unless Node's permission model is on.
The queue-owner uses in the same files are not an XMD provider path. This
correction was never a local patch.

## Released module origin

JSR serves `@executablemd/acp` as remote modules, which have no file path. The
released client looks for its own version only when it is first asked, and only
beside a `file:` module, since 0.27.4
([openclaw/acpx#1170](https://github.com/openclaw/acpx/pull/1170)). The version is
what the client calls itself in ACP `initialize`. A file reports the version of the
package around it, and a remote module reports `0.0.0-unknown`. An `acpx` version
in the npm package environment wins in both. No local origin patch remains.

Two other uses of a module's own path need no change. `defaultResolvePackageRoot` in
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

Sibling declaration imports name their colocated `.d.ts` files, and every
generated file ends in a newline. Since 0.27.1 the published package carries no
source maps or source-map references, so nothing is removed for them. Undoing
those adaptations reproduces every otherwise unpatched upstream file exactly.

Refresh only from an exact integrity-verified npm artifact. Copy its transitive
runtime closure into `upstream/`, apply the declared local changes to
`generated/`, refresh the manifest and run Tier AV plus the behavioral tiers.
Keep the materialization patch and packaging exceptions until a released API
preserves explicit backend acceptance, non-asserting occupancy and the joined
asserting-save barrier. Released seams never authorize deleting that contract
or the complete vendor directory.
