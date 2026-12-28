# Embedded ACP adapter provenance

This directory carries the maintained Codex tarball and the Claude preparation recipe. Every command that runs
one of those providers — `xmd run` and `xmd plan` — executes
those instead of the adapter `npx` would resolve.

| Provider | Package | Version | Contracts |
| --- | --- | --- | --- |
| `codex` | `@agentclientprotocol/codex-acp` | 1.8.0 | `_meta.codex.turnId`, `executablemd.session-materialization/v1`, `_meta.agentSessionId` |
| `claude` | `@agentclientprotocol/claude-agent-acp` | 0.70.0 | `_meta.claudeCode.assistantMessageUuid`, `executablemd.session-materialization/v1`, `_meta.agentSessionId` |

`MANIFEST.json` records, for each: the exact upstream base and patched commit,
the preparation command, snapshot byte length and SHA-256, and complete file list.
For Codex it also records the readable source patch with its SHA-256, the
patched lockfile and the built executable hashes. Codex remains in `generated/snapshots.ts`; deps generates Claude in `packages/acp/generated/claude-snapshot.ts`.

## Why this exists

Three facts XMD needs, none of which a published adapter reports.

### Which turn a Prompt completed

A Prompt can retain which provider turn it completed
(`specs/acp-client-spec.md`). The identity can only come from the
adapter, on the ACP `PromptResponse._meta` of the exact response that completed
the turn — nothing else names it. Transcript text repeats, another turn's token
is a different turn, a provider's current head is a later point, and prompt or
journal order is position rather than identity.

No published Codex or Claude adapter reports it yet. Both changes are submitted
upstream and unmerged:

- <https://github.com/agentclientprotocol/codex-acp/pull/438>
- <https://github.com/agentclientprotocol/claude-agent-acp/pull/1047>

Until those release, a run using a published adapter completes every Prompt and
retains nothing — silently, after being told it was continuing an exact
conversation.

### Whether the backend accepted a turn

A new `<Session>` names a session; it does not create one. The conversation
begins when a backend accepts the first turn, and only the adapter is in a
position to say when that happened (`specs/acp-client-spec.md`). Everything else
a turn produces — text, a stop reason, a terminal response, a checkpoint token —
says the adapter is talking, and a client that read one of those as acceptance
would retain a conversation the backend may never have made.

Both adapters now report it the same way, on the same versioned key: a standard
ACP `session_info_update` whose update `_meta` carries
`{"executablemd.session-materialization/v1": {"state": "accepted"}}`, published
once per accepted turn, at the provider-specific boundary where acceptance
becomes true — Codex wherever the App Server answers with a turn, whether the
prompt reached it through `turn/start` or through a turn-starting command
(`/review`, `/goal <objective>`, `/goal resume`); Claude when the SDK reports
that exact queued command dispatched. A command that starts no turn reports
nothing, because nothing was accepted. It carries no session information of its
own, so a client not waiting for it reads nothing.

`materializationContract` in `MANIFEST.json` records it separately from
`contract` above: which turn completed and whether a backend accepted one are
different claims, and an adapter could carry either without the other.

### Which conversation the provider actually opened

Handing a running session to the provider's own CLI needs the identity that CLI
addresses — for Codex, the App Server thread the adapter created or reopened.
Codex allocates it, so a client cannot know it without being told. Claude's
adapter requests a name but confirms the conversation the backend actually opens.
Its snapshot returns `_meta.agentSessionId` on new/load/resume only after its
owned SDK Query supplies a successful SessionStart lifecycle response with that
exact `session_id`. One fixed no-op command hook, using the adapter's own Node
runtime, is composed into settings before startup or resume. Deliberate settings
and hooks survive; disabled, absent, failed, conflicting or mismatched
confirmation refuses. The reader records identity refusal before closing its SDK
iterator, whose cleanup can release pending setup lookups. Session publication
rechecks reader failure and disposal after optional SDK setup, before registering
or answering success. One owned reader buffers early unrelated messages and
retains the explicit acceptance and exact completed-prompt checkpoint handling.
Fresh confirmation stays provisional until acceptance and the asserting save.
Native Claude allocation remains client-allocated, independently of metadata.

The Claude source revision recorded in MANIFEST.json extends the retained patch
at `54df80cbb41f2aa56195fd56b4dc2a88295049af`; its local source patch and build
receipt are supplied with the implementation evidence. The pin records source
identity, not an unperformed independent review.

Upstream Codex ACP 1.8.0 returns that thread id only as the top-level ACP `sessionId`, which
is the ACP session's own name. A client cannot tell from it whether the provider
allocated the identity or the client did, and reading it as native identity would
mean asserting a thread the App Server may never have confirmed. The snapshot
therefore reports it explicitly on the response `_meta` of `session/new`,
`session/load` and `session/resume`, as `{"agentSessionId": "<thread id>"}`,
taken from the thread the App Server answered with rather than the one requested.

PR #438 carries turn identity. The native identity and acceptance changes
originate in the [previous producer](https://github.com/taras/codex-acp/tree/e1a15637c13e85cca05cd8ba398c5cef92dcaf33).
The current source patch carries all three contracts forward.

`identityContract` in `MANIFEST.json` records this third contract for both adapters, for
the same reason `materializationContract` is separate: an adapter could report a
turn identity, acceptance or backend session identity without the others.

These snapshots are what stands in until both land upstream.

## What is carried, and what is not

The **adapter** is carried. The **agent** is not: neither snapshot contains the
`claude` or `codex` binary, and neither would be legitimate to redistribute here.
Both adapters run the CLI installed on the host. Codex depends on no Codex CLI
package. Claude carries one patched SDK runtime, and its two remaining
dependencies travel in an archive of their own. The original SDK
package and its platform executables are absent from fresh materializations.

## Preparing the carried modules

Codex retains its maintained archive and module. The [v1.8.0 release](https://github.com/agentclientprotocol/codex-acp/releases/tag/v1.8.0)
gives a completed subagent activity a title when its first ACP notification is
a `tool_call`. Activities that already sent a `tool_call` finish with a
`tool_call_update` for that ID.

The upstream npm package records the tag commit as its `gitHead`. Its
unmodified tarball has SHA-256
`5469c82d3545b1112622544e16b4d6931c22adf322fbf20e7664ee8fc8937ab2`.
The readable `codex/adapter.patch` applies to that tag and reproduces local
`patchedCommit` with tree `98fff30249b8fc6f9542eaf31072ae2752d9a858`.
It carries the metadata contracts, launches `CODEX_PATH` or the host's
`codex`, and removes the upstream `@openai/codex` dependency and lock entries.
It also removes the automatic title generation hook. Upstream opens a separate
model turn for that title using host defaults. XMD keeps the existing
prompt-derived fallback title and one provider turn per Prompt.
In private scratch, with `XMD` naming this checkout, reproduce the archive:

```sh
git clone https://github.com/agentclientprotocol/codex-acp.git && cd codex-acp
git checkout 87997e2627e8fa246a49de533c612f6196c4004e
git apply "$XMD/packages/acp/vendor/adapters/codex/adapter.patch"
npm ci --ignore-scripts && npm run build && npm pack --ignore-scripts
```

The lockfile pins the compiler, esbuild 0.28.2. The reviewed build used Node
26.5.1 and npm 11.17.0. Every recorded hash in `MANIFEST.json`, from the patch
through the executable and the archive, must match. The encoder below only
embeds that verified archive and does not rebuild source:

```sh
deno run --allow-all scripts/build-adapter-snapshots.ts
pnpm exec oxfmt packages/acp/vendor/adapters/generated/snapshots.ts
```

Claude is generated by `deno task deps` (also part of `deno task setup`).
`claude/recipe.json` records the exact public source URL, commit/tree/archive
hash, SDK URL/integrity/module/declaration hashes, source lock and compiler pins,
patch preimages/postimages, transform hash, executable map and expected output
hashes. `claude/adapter.patch` and `claude/sdk-transform.mjs` are readable inputs.
Complete producer packages and pristine SDK source are fetched into private
preparation scratch and are never tracked or shipped.

The same module carries Claude's dependency archive: `@agentclientprotocol/sdk`
1.3.0 and `zod` 4.4.3, as upstream's lock pins them and the recipe's `dependencies`
repeat. Their files are packed as installed, by the same packer, without the
declarations, TypeScript source and source maps that Node never loads.
`expected.dependencies` records the archive's hash and length.

[Bun can run the same preparation](../../../../specs/release-process-spec.md#preparing-it-with-bun)
without Node or npm, and yields the same bytes.

Preparation verifies every input and patch site, compiles with the pinned
compiler, and compares all 29 executable hashes with the reviewed runtime. It
packages only those executables, truthful runtime metadata, README and separate
licenses. The deterministic container uses sorted regular tar members, fixed
metadata and stored gzip blocks. Input or output mismatch refuses before atomic
publication. Cancellation joins owned tools/writes before removing scratch.

The resulting gitignored module is explicitly included in JSR, copied and
emitted by the npm builder, and imported by canonical host/release compilation.
Those consumers refuse missing or stale preparation with `deno task setup`;
they never download producer inputs or repair output. Two private fresh setups
prove reproducibility; distribution tests exercise the actual selected/emitted
module and installed runtime. Build cache purity is checked by `verify:clean`.

## Which session Claude's notices name

When a person approves a plan with a "clear context" choice, the Claude adapter
continues the same ACP session in a new Claude conversation. Its replies kept
naming the ACP session, but notices such as a hook's reason for stopping named the
new conversation. ACPX records and publishes only updates for the session it
opened, so those notices were lost, and a turn that a hook stopped had an empty
reply.

The recipe names the ACP session in all thirteen of those places. Eleven are the
lines of upstream
[`bf0d25f`](https://github.com/agentclientprotocol/claude-agent-acp/commit/bf0d25f90dfbdeae5c5fa4ff60f4d85f197072aa),
merged in claude-agent-acp#1153 and released in 0.82.0. The other two report a
completed compaction (#1895). Upstream moved its own compaction messages to the
ACP session in
[`543a9a2`](https://github.com/agentclientprotocol/claude-agent-acp/commit/543a9a2f97429659bb28d09691a71e4c99e41ed5)
(claude-agent-acp#1134) while also changing their lifecycle; this recipe keeps
XMD's. Tier EA19 covers a hook's reason, a compaction and the context reading
after it.

A later load or resume still reopens the conversation from before the approval.
Upstream ended that in 0.117.1 by removing the choice.

## How one reaches the disk

`packages/acp/src/adapter-snapshots.ts` materializes a snapshot under its own
SHA-256 beneath a host-owned root. Content-addressed, so identity is the
location and nothing has to decide whether an existing directory is current.

The command is derived from the digest, so it answers before anything is
installed — which is what lets a session key be built from it early and never
change underneath. Materialization itself is lazy: it happens only for a
selection this build carries a snapshot for, and only just before the first
operation that could spawn that adapter — the provider's availability probe,
which is earlier than any `<Session>` request and earlier than any turn. A
document that opens no `<Session>` installs nothing.

The standalone Bun executable is the exception. Its build compiles both adapters into
it from the same verified archives, and it runs those instead of a tree. It carries the
archives as well, with their licences and notices, because diagnosis still runs an
adapter from disk.

Codex's code is compiled unmodified. Claude's is compiled with the two changes in
[`claude/standalone.json`](claude/standalone.json): the command of its startup hook, and
the test that chooses `bun` for a JavaScript `claude`. Each entry gives the file, the
reason, the text before and after, and the changed file's SHA-256. To reproduce a
changed file, take it from the archive the record names and replace that text once.
`scripts/lib/carried-adapters.ts` does the same at build time and refuses any other
result. The archive, its digest and every other host's copy have neither change.

Both adapters are unpacked from verified archives:
`packages/acp/src/adapter-archive.ts` reads them, and no command runs. Codex's
archive holds the whole adapter; Claude's dependencies come from the second one.

Publication is one rename out of a private staging directory, and a marker
naming the digest is written last and read first. A concurrent run either wins
that rename or finds the directory already there; both verify before use,
Claude's dependencies included. An
unpublished tree at the target is abandoned work and is replaced, because a
rename cannot overwrite a non-empty directory and leaving it would wedge that
adapter permanently.

Every failure refuses: a digest that does not match, an install that fails, a
missing entry point, a marker naming another snapshot. Nothing falls back to the
published adapter — doing so would produce exactly the silent, token-free run
this exists to prevent.

The registry the workflow profile installs overlays these two providers onto
ACPX's own, rather than replacing it. Codex and Claude resolve to their exact
embedded snapshots and never fall through — a snapshot that cannot be verified,
materialized or launched refuses that agent instead. Every other agent name
delegates unchanged to the baseline registry, resolving to the same command and
retaining the same compatibility identity as it did before any adapter was
carried here.

A missing acceptance marker is a different matter, and deliberately so: no
fallback promotes a session in its place, so a first turn that never reports
acceptance leaves the session unestablished rather than silently retained.

A missing checkpoint affects only association retention. An agent that reports
no turn identity — because this build overrides nothing for it, or because the
metadata was absent or unreadable — completes its Prompt exactly as it always
did; the run simply holds no association for it.

## Licences

Claude's dependency archive holds each package's own `LICENSE`: Apache-2.0 for
`@agentclientprotocol/sdk` and MIT for `zod`.

Both adapter packages are Apache-2.0. Each provider directory carries the
adapter's upstream `LICENSE`, and each runtime archive contains its own copy. Claude's carried Agent SDK bytes have separate terms, recorded in
[the SDK notice](claude/SDK-NOTICE.md), also carried as `SDK-NOTICE.md` in the runtime archive. The SDK is not Apache-2.0 adapter source.

## Who owns this

Issue #636 is the exit gate. Each provider returns independently to an exact
qualifying upstream release once that release carries the same contract and the
same protocol evidence passes; the snapshot for the other stays until its own
release exists.

This is separate from #629, which owns the ACPX `checkpointMeta` patch, and from
#566, which owns the ACPX `agentProcessEnv` patch. Those are patches to a
runtime this repository imports. These are whole packages it executes.

### Host Claude and fresh installation

The retained Claude adapter uses the host's selected `CLAUDE_CODE_EXECUTABLE`,
or `claude` resolved through the host execution environment. A missing or
unlaunchable selection refuses before a model prompt. Only the matching child
receives the selected path; durable session records and parent environment do
not. Explicit custom agent commands keep their selection.

Fresh Claude materialization writes the adapter and its two carried dependencies;
the original SDK package and its platform executable packages are physically
absent. An existing directory for this digest is reused unchanged when its adapter
and dependencies verify, and replaced otherwise. Another snapshot has its own
digest directory.

### Host Codex and fresh installation

The retained Codex adapter uses the host's nonempty `CODEX_PATH`, or `codex`
resolved through the host execution environment. A missing or unlaunchable
selection refuses before inference, and a bad explicit selection never retries
`codex`. Only the matching child receives the selected path; durable session
records and parent environment do not. Explicit custom agent commands keep their
selection, and native-bound work keeps its observed executable.

Fresh materialization installs the Codex adapter package alone. Its build
compiles in every dependency the package names, none of which is
`@openai/codex`, so no Codex CLI or platform executable package appears. The
repacked snapshot has its own digest directory; earlier caches are neither
migrated nor reused.

### Claude native close and startup cleanup

Producer `e3a6ceb7a50e1151fb49322ea83d331a4c8b74ca` extends
`bea799c86d16ed2b1bf1cfe8d7fd6e22e6525b56`. Its opening account exists before cwd
validation and owns settings, input, callbacks and the Query reader until cleanup
finishes or the same Query transfers to a Session. Disposal initiates shutdown
for every opening and Session and joins their cleanup. A refused opening publishes
no Session or acceptance; the initiating identity failure remains primary.

The private SDK remains version 0.3.238. Its default transport retains actual
native child close, separately from exit status and its bounded exit wait.
`Query.return(undefined)` joins that completion through the existing idempotent
cleanup promise. Custom spawners keep their exit/error-only contract and the
default launcher's executable selection, arguments, stderr and escalation remain.

The preparation recipe preserves these reviewed executable bytes. Its readable
SDK transformation checks the complete pristine hash and each unique patch site
in private scratch. Only repaired `dist/sdk/sdk.mjs` ships; every runtime SDK
import reaches it through `dist/claude-sdk.js`. Compiler declarations remain a
verified build input. They, the pristine SDK and the transform are absent from
the runtime archive; repository preparation reproduces the shipped bytes from
pinned public inputs instead.

### Claude resumed model under an explicit use

The readable `claude/adapter.patch` extends producer
`e3a6ceb7a50e1151fb49322ea83d331a4c8b74ca` with one local change for #1177; no
upstream commit carries it. A `session/load` or `session/resume` whose `_meta`
carries `"executablemd.has-explicit-model/v1": true` belongs to a client use
that names its own model. On that branch only, `createSession` skips
`getAvailableModels`' environment/settings reassertion and calls
`observeResumedModel`: the backend's `getContextUsage` model is the current
model selection verbatim, with the offered catalog and allowlist unchanged. A
failed or empty report, or one no offered model names exactly, refuses with an
invalid-request error before any prompt, so a client never reads it as a missing
conversation to replace. The marker is never passed into SDK options. Fresh,
unmarked and effort-only initialization keep the existing priority. The recipe
records the changed patch, `src/acp-agent.ts` postimage, `dist/acp-agent.js`
runtime and output hashes; source, SDK and compiler pins are unchanged.

## Context compaction transport (#1895)

The local Codex producer commit `aac96541c68ffb22335108d8f840abb8c33a50f7`
normalizes compaction item lifecycle and legacy thread notifications into
structured ACP completions. Correlation belongs to one turn; lifecycle IDs
distinguish multiple completions, and the legacy turn signal contributes at
most one completion without duplicating the first identified item. It emits no
assistant banner or ordinary tool activity for compaction.

The Claude recipe extends the reviewed producer with structured completion
updates from status success and compact boundaries. One active compaction joins
those signals; boundary UUIDs suppress repeats. Starts and failures emit no
assistant banners. The existing usage refresh stays independent. The recipe
pins the source postimages, compiled runtime and deterministic archive.

Claude compaction correlation also ends an in-progress attempt on a neutral
status without a result. Distinct compact-boundary UUIDs remain distinct while
repeated boundaries share a completion; cancellation alone confirms nothing.
