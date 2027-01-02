# Specification: Release process

* **Status:** Current
* **Scope:** How a version of executable.md ships: tagging, binary release, and
  npm/JSR package publishing.

---

## 1. Overview

Every merge to `main` updates a rolling draft release whose notes list the
PRs merged since the last published release. A release is triggered by a
maintainer publishing that draft via the GitHub Releases UI, which creates a
`vX.Y.Z` tag from `main`. No workflow creates tags.

The tag starts two workflows: `release.yml` builds the `xmd` executables and the
npm tarballs through the Bun release rehearsal (§15), attests the executables,
and attaches them to the release; `publish-packages.yml` publishes
every `@executablemd/*` package to npm (primary) and JSR (secondary). npm publishes
per package; JSR publishes all workspace packages together. Binaries come
first: `publish-packages.yml` publishes nothing until `release.yml` succeeds,
so npm versions never exist without matching binaries. It also publishes nothing
*else*: the tarball each npm job uploads is one that same successful release run
already built, verified in a consumer and uploaded as `bun-npm-rehearsal`, so
the bytes on npm are bytes that pipeline examined. Both workflows build
from the tag's commit. [Prepared Claude adapter](#11-prepared-claude-adapter) and [prepared terminal runtime](#12-prepared-terminal-runtime-executablemdcli) describe the generated inputs both distributions carry.

```mermaid
sequenceDiagram
    actor M as Maintainer
    participant DR as draft-release.yml
    participant GH as GitHub
    participant R as release.yml
    participant BR as bun-release-rehearsal.yml
    participant PP as publish-packages.yml
    participant PO as publish-one.yml (per package)
    participant NPM as npm
    participant JSR as JSR

    GH->>DR: push: main (PR merged)
    DR->>GH: update draft release changelog
    M->>GH: publish the draft → tag vX.Y.Z from main
    GH->>R: push: tags v*
    GH->>PP: push: tags v*
    R->>R: validate tag matches every manifest
    R->>BR: call the rehearsal on the tagged revision<br/>(read-only, same run)
    BR->>R: five verified executables + checksums.txt,<br/>verified npm tarballs (bun-npm-rehearsal)
    R->>GH: attest the verified subjects,<br/>attach binaries + checksums to the release
    PP->>PP: validate tag matches every manifest,<br/>observe the release.yml run for this<br/>tag and commit until it succeeds
    PP->>PO: one call per package,<br/>needs-ordered (deps first),<br/>carrying that run's id
    M-->>PO: approve npm-publish environment
    PO->>GH: download bun-npm-rehearsal from that run,<br/>select and check this package's tarball
    PO->>NPM: npm publish that tarball --access public (OIDC,<br/>skipped if version already published)
    PP->>JSR: deno publish (whole workspace,<br/>already-published members skipped)
```

## 2. Version lockstep

**A workspace member is publishable when its `deno.json` declares a `name`
under `@executablemd`, its `package.json` does not declare `"private": true`,
and both manifests are present.** That is the whole definition, and everything
that selects release members uses it: the publish-workflow generator, the npm
builder, `deno task bump`, both tag-time gates and the pull-request check.
Membership is therefore the workspace and not a list — a new package joins by
existing. `packages/test-support` is private, and it stays at `0.0.0`.

Identity comes from `deno.json` because that is the name the packages actually
publish under. Nothing requires the two manifests to agree about it, so a
selector reading `package.json`'s name instead would admit a different set, and
a set the gates disagree about is a tag that publishes one half of a release.
Both manifests must be present for the same reason: no `deno.json` is no JSR
entry, and no `package.json` is no npm package.

Every publishable member declares the same version in both its manifests.
`packages/cli/src/cli.ts` imports `packages/cli/deno.json` and reads `version`
from it, so the compiled binary reports the manifest version — the manifests
are the single source.

Three checks hold that. `scripts/lib/version-lockstep.ts` answers it for a pull
request, where the drift is introduced and where it is still cheap: it reports
every manifest that declares a different version from its siblings, and every
`bun.lock` workspace entry that has gone stale or missing. The other two are the
tag-time gates — `release.yml` before the binaries, `publish-packages.yml`
before the packages — and each refuses a tag every publishable manifest does not
declare, so the tag and the manifests cannot diverge.

A gate that reads fewer manifests than the other is the failure this
arrangement exists to prevent. `v0.13.0` published its binaries and none of its
packages because `release.yml` read `packages/cli/deno.json` alone: the release
branch had been bumped before `packages/git` existed, cli matched the tag, and
only the package gate noticed that git did not.

To cut a release: run `deno task bump <version>` (stamps every manifest),
restamp the workspace versions in `bun.lock`, merge to `main`, then publish the
draft release — its tag follows the manifests (§3).

`bun.lock` records a `version` for every workspace member, and the bump task
does not touch it — `bun install` will not restamp those entries either, since
they already satisfy the lockfile. Left alone they keep the previous release's
number, which the lockstep check reports, so restamping them is part of cutting
the release rather than a tidying step afterwards. Only the members whose `name`
is an `@executablemd` package change; an unrelated dependency that happens to
share the old version number must not.

The bump touches nothing else.

## 3. Workflows

- **`draft-release.yml`** (`push: main`): maintains the rolling draft release
  with release-drafter (config: `.github/release-drafter.yml`). Each merged PR
  appends a changelog line; publishing the draft cuts the release. After every
  merge the workflow syncs the draft with the manifests: when the manifest
  version is already released, the draft's notes carry a warning banner saying
  the manifests need bumping; once bumped, the banner clears and the draft's
  tag and title default to the guard-passing `v<version>`.
- **`release.yml`** (`push: tags v*`): three jobs — refuse the tag, build it,
  publish it.

  The `preflight` job validates the tag
  against both manifests of every publishable member (§2); on mismatch it flags
  the just-published release on
  the Releases page — caution note in the notes, a failed title, and the
  prerelease marker — so a forgotten bump is visible where the release was
  made, then refuses to build. Having refused nothing, it records the version
  those manifests agree on as a step output. Nothing downstream strips the ref
  again: a release rehearses and ships the number this gate checked.

  The `build` job is that version handed to the
  [Bun release rehearsal](#15-bun-executable-release-rehearsal), called as a
  reusable workflow from the tagged revision. A release therefore publishes the
  rehearsal's candidates: each executable built natively on its own runner
  through `scripts/build-bun.ts`, which embeds every asset from the one
  canonical list (§10), smoked for its packaged documentation, run with an empty
  executable search directory, upgraded into on Windows, and checked as an exact
  asset set against the shipped release-target table. Those jobs run in this
  same workflow run, so their `bun-release-rehearsal` artifact is the caller's
  to download by name. The called workflow declares `contents: read` and the
  calling job caps it there as well, so no job that builds an executable holds a
  scope that could attest or publish one.

  The `release` job promotes that one artifact and nothing else — the same run
  also holds the per-target candidates and the transfer packets, and a nameless
  download would merge all of them into the published files. It re-derives the
  admitted asset set from `packages/cli/src/release-targets.ts` at the tag,
  requires the downloaded set to be exactly those executables plus
  `checksums.txt`, requires that file to name each of them exactly once in GNU
  `sha256sum` format, and verifies every digest against the bytes it is about to
  upload. Then it attests them with a commit-pinned `actions/attest`, passing
  the verified file to `subject-checksums`: GitHub publishes build provenance
  for all five executables in one attestation, and `checksums.txt` — the subject
  list rather than an artifact anybody verifies provenance for — is not among
  the subjects. That input reads its digests from the file instead of re-hashing
  the executables, which is why the verification stands in front of it. The
  publish step is the only step after the attestation, and the `release` job
  needs `build`, so a failed build, a failed verification or a failed
  attestation withholds every binary instead of releasing an unattested one.

  No recompiling: the bytes attested and attached are the bytes those native
  runners produced. `packages/cli/src/compiled.ts` and `scripts/compile.ts`
  remain the canonical Deno compile for `deno task build` and `verify:clean`
  (§8, §10); no workflow reaches them.
- **`publish-packages.yml`** (`push: tags v*`): GENERATED by
  `scripts/gen-publish-workflow.md` — an executable markdown document that
  expands the root `workspace` entries (including one-level globs such as
  `packages/*`) and derives one job per publishable member (§2) — never edited
  by hand. A member held back by `"private": true` appears in no npm job, so a
  package can land its foundation on `main` before it is ready to publish;
  clearing the flag adds it back on the next regeneration. Such a member also
  declares no `deno.json` `name` and no `exports`, so `deno install` warns about
  neither an unpublishable name nor a missing `exports`, and `deno publish`
  finds no JSR entry to publish either; both fields land in the same PR that
  clears the private flag. The two conditions are independent rules, and no
  repository member reaches the second one on its own, so
  `scripts/tests/publish-workflow-generator.test.ts` runs the generator over a
  fixture member that holds a full JSR identity and declares `"private": true`.
  Run
  `deno task gen:publish-workflow` after adding/removing a
  workspace package or changing its `@executablemd` dependencies; CI's `lint`
  job runs the same generator under Bun and fails if the committed file is
  stale. Its `version` job validates the tag against
  every manifest and then waits on the `release.yml` run for this tag and this
  commit: 180 polls, each followed by a 30-second sleep. The sleeps alone budget
  90 minutes, and the one API call per poll pushes the wall time a little past
  it.
  A run that has completed successfully releases the packages on the poll that
  sees it; one that has completed with any other conclusion fails the job there,
  without waiting out the remaining polls; and a wait that exhausts the polls
  fails too. Every exit but success withholds the packages, so npm never gains a
  version whose binaries are missing or still being built.

  That wait also *names* the run, because the packages are published out of it.
  Each poll reads the run's id, status and conclusion out of one response, so
  the id the job outputs is the id of the run whose success it observed. Two
  requests can answer about two different runs, and the id would then be a claim
  nothing had seen succeed — which is the whole hazard this step exists to
  avoid, since that id selects the bytes that reach npm. A run qualifies on
  `event`, `head_branch` and `head_sha` together: the commit alone admits a
  `release.yml` run started by a *different* tag at the same commit, whose
  artifact carries that tag's version. A tag push records the tag in
  `head_branch`, which is what makes the tag checkable at all. Where several
  runs match, it is the newest — a re-run keeps its run id, so recovery (§7)
  does not change the answer. The `version` job therefore carries two outputs,
  the version and that run id, and the generator passes both to every
  `publish-one.yml` call.

  The budget covers the pipeline it waits on. `release.yml` builds through the
  rehearsal (§15), whose prepare, candidate and assemble timeouts total 55
  minutes on their own, and each of those jobs — plus the preflight and publish
  jobs around them — queues for a runner before its own timeout starts. A
  smaller budget makes queueing alone enough to refuse a release that is still
  building correctly.

  It then fans out one `publish-one.yml` call per
  package, ordered with `needs:` so dependencies publish before dependents
  (leaves run in parallel), plus one `jsr` job for the whole workspace.

  `@executablemd/agent` publishes after `core`, `durable-streams` and
  `runtime`, which it depends on, and before `acp`, `test-agent`
  and `cli`, which declare it. Those edges come from the manifests like every
  other, so a package that starts importing Agent gains its edge at the next
  regeneration.

  That ordering is a publication guarantee, not a build one. No job here builds
  anything: every tarball was built and verified together, in the release run
  the gate named, before any of these jobs started. So no job waits for
  another's artifact to reach npm. What the edges still buy is that a failed
  upstream publish withholds every dependent: whatever npm ends up holding is
  dependency-closed, and never a dependent whose dependency never published.
- **`publish-one.yml`** (`workflow_call`, inputs `package`/`version`/`release-run-id`):
  publishes one package to npm from the tarball that release run already built.
  Runs in the `npm-publish` environment. It downloads `bun-npm-rehearsal` from
  the named run — a cross-run artifact read, which is what the `actions: read`
  scope on the calling workflow pays for and which needs the token passed to the
  download explicitly — then selects this package's tarball out of it and checks
  the tarball before npm sees it. npm publishing is idempotent: it skips an
  already-published version. Library entry points come from the member's
  `deno.json` `exports`; an executable comes from its `package.json` `bin`, so
  the npm CLI ships `packages/cli/src/bun-npm.ts`, which needs Bun on `PATH`,
  while JSR gets the Deno entrypoint.

  **Selection is by the packer's own naming, and identity is checked after it.**
  The artifact carries every publishable member's tarball, named
  `<scope>-<name>-<version>.tgz` — the published name with its leading `@`
  dropped and its `/` flattened to `-` (§10). The job derives that file name from
  the `@executablemd` name in this member's `deno.json` and the version it was
  called with, and refuses a member whose `package.json` declares
  `"private": true`: membership is read here the way every other selector reads
  it (§2), so this boundary admits exactly the set the generator fans out. A file
  name is a claim, though, so the job then reads `package/package.json` out of
  the selected tarball and requires the `name` and `version` inside it to be the
  ones it asked for. Every one of those is a closed refusal — a wrong run id, a
  wrong package, a wrong version or an absent artifact publishes nothing — and
  they all happen before npm is invoked, because a wrong publish cannot be taken
  back.

  **npm receives the tarball itself.** `npm publish <tarball>` uploads those
  exact bytes and reads the name and version it registers from that tarball's
  own manifest, so what reaches the registry is what the release run verified in
  a consumer, not a second build of the same source. Node and npm are installed
  in this job for that upload and nothing else; it runs no Deno, builds no
  package, and publishes from outside the checkout, so npm never reads this
  repository.

No published package may depend on a `jsr:` specifier. A consumer installing one
would need a `@jsr:registry` mapping in their own npm configuration — something
a package cannot ship, because npm strips `.npmrc` from published tarballs. The
packer that builds what a release publishes refuses such a specifier outright,
naming it a nonportable import rather than rewriting it (§10). dnt instead
rewrites one into a `@jsr/*` npm dependency the default registry does not serve,
so verify it on that builder's emitted manifest: after a `scripts/build-npm.ts`
run, `packages/<name>/npm/package.json` declares no `@jsr/*` dependency.

### Building a package with dnt

`scripts/build-npm.ts` is the dnt build. No workflow runs it: a release
publishes the tarballs the Bun packer produced on the tagged revision (§10), and
this builder is what a developer and the npm package suites run to inspect an
emitted package from a working tree. The two builders answer the same questions
about a package's emitted shape, which is why the suites that check entry
points, packaged assets and manifest ranges still drive this one.

The checkout includes the verified [prepared Claude adapter](#11-prepared-claude-adapter) and [prepared terminal runtime](#12-prepared-terminal-runtime-executablemdcli) before this builder walks its graph. A third party's notice is no module, so the builder copies it beside the emitted modules it covers: the prepared runtimes' notices.

It runs in two phases.

**Phase 1 builds the local closure.** The requested package's internal
dependencies are built first — depth-first over the `workspace:*` dependencies,
each at most once, so a diamond shares one artifact — and are handed to dnt as
absolute `file:<package-dir>/npm` ranges naming the artifacts this same
invocation produced. The install and the type check therefore resolve every
sibling from the working tree, which is what a branch changing a shared API
needs, and no build asks npm for a package from its own release.

dnt starts every bin with a Node interpreter line. The build puts back the line
the bin's source names, and refuses a bin that names none.

After dnt emits a package, the build restores its supplied `.d.ts` files and
type-only siblings in directories present in the emitted type graph. These exact
declarations reach dependent builds before installation and type checking, so a
vendored JavaScript module keeps the interface its source package supplies.

**Phase 2 finalizes every manifest together**, once the last dnt call has
returned. Each internal `file:` range becomes the sibling's `^<version>`, taken
from the workspace manifests rather than from the version on the command line.
It is the whole closure at once and not each package as its own build
finishes. A sibling rewritten early describes a dependency only the registry
could supply, and whether the rest of the closure survives that depends on how
npm installs a local directory and on what that sibling's own build left in its
`node_modules`: nothing goes wrong under the default symlink layout, while under
`install-links=true` the dependent's install fails. Finalizing at the end is
what makes the build independent of both. No install or type check runs after
finalization begins.

**A package that names `main` can be selected by name.** dnt writes an export map
that answers the `import` condition alone. `xmd --plugin=<package>` resolves the
name as `require` does, so that map would publish a Plugin nobody could select.
For a member whose `package.json` names a `main` module, finalization adds a
`default` condition to the root entry. It names the same module and comes last,
so an importer gets what it got before. The build fails when such a member
exports no root entry.

**The result is publishable, or the build fails.** Before reporting success the
builder inspects every generated manifest and refuses a dependency range
beginning with `workspace:` or `file:`, and any string naming the checkout's
path or `file:` URL. A known internal range is rewritten; anything else local is
an unexpected dependency, and normalizing it away is exactly the edit that would
make an unpublishable artifact look fine. An internal dependency that no
workspace member declares is refused by name before its dependent is built —
there is no registry fallback, because falling back is how a misspelled member
would quietly restore the wait this design removes.

There is no separate verification mode: one invocation answers every question
asked of this builder.

`DNT_SKIP_INSTALL=1` skips the install and the type check, for exercising the
tooling. It covers only packages that declare no `workspace:*` dependencies. dnt
emits through TypeScript, which resolves from the output directory, so the
install is what supplies a sibling's declarations; without it a sibling resolves
to its workspace source and lands in the package. The builder therefore refuses
a package that declares one, naming the dependencies and leaving the output
directory empty. Release workflows never set the variable.

### JSR publishing

ACP explicitly includes its ignored [prepared Claude module](#11-prepared-claude-adapter) in the selected package files. The CLI explicitly includes its ignored [prepared terminal runtime](#12-prepared-terminal-runtime-executablemdcli) and excludes that runtime's producer inputs.

`deno publish` runs once from the repo root and publishes every workspace member
together. Members reference each other by bare name (`@executablemd/core`) with
no import-map entry: Deno resolves those through workspace membership, and
`deno publish` records them as `jsr:` dependencies. A member manifest must not
map a sibling to a relative path — a path that leaves the package root resolves
against the publish root and the module graph fails to build.

A JSR failure fails the release. The job needs no idempotency guard of its own:
the pinned Deno v2.9.1 queries the registry and skips each workspace member JSR
already carries at that version, member by member. A rerun after a partial publish
therefore completes exactly the members that are missing, and a rerun after a
complete publish exits 0 without republishing. Never gate the job on one
package's existence — whether `core` is published says nothing about the other
six.

`deno task check:jsr` runs the same command with `--dry-run` and is a required
CI job on every PR (§3, `ci.yml`). It enforces JSR's fast-check rules, so every
symbol in a package's public API needs an explicit type annotation and no export
may be a destructuring. It does not exercise the publish-time module-graph
rewrite, which only a real publish reaches.

## 4. npm authentication (OIDC, no token)

`publish-one.yml` authenticates to npm with GitHub Actions OIDC trusted
publishing; the repo holds no npm token. Each package's trusted publisher on
npmjs.com (Settings → Trusted Publisher → GitHub Actions):

| Field                | Value                  |
| -------------------- | ---------------------- |
| Organization or user | `taras`                |
| Repository           | `executable.md`        |
| Workflow filename    | `publish-packages.yml` |
| Environment name     | `npm-publish`          |
| Allowed actions      | `npm publish`          |

npm validates the **calling** workflow's filename for `workflow_call`, not the
reusable `publish-one.yml`. Binding the environment name makes npm reject OIDC
tokens minted outside the gated environment.

That same trusted publisher is what makes the packages carry provenance: npm
generates it automatically for a public package published from a public
repository over OIDC, which is exactly this path. `npm publish --provenance` is
therefore intentionally absent — the flag would add nothing the identity npm
already validated does not supply.

Publishing a built tarball rather than a directory (§3) changes none of this.
The spec on the command line selects which bytes are uploaded; everything the
registry is told about the package — the name OIDC is exchanged for, the name
and version registered, and the subject a provenance statement is made about —
npm reads from the manifest inside those bytes. What the trusted publisher
validates is the workflow, the environment and the repository, none of which the
tarball form touches.

The binaries carry provenance of their own (§3), attached to GitHub rather than
to a registry. A consumer verifies a downloaded one against this repository:

```sh
gh attestation verify ./xmd-<target> -R taras/executable.md
```

## 5. Protection configuration

- The **`npm-publish` environment** requires reviewer approval and deploys
  only for `v*` tags, and every npm trusted publisher is bound to it (§4). The
  `jsr` job runs in it too, so both registries admit the same publishers.
- **Rulesets** require PRs into `main` and restrict `v*` tag creation to
  maintainers.

## 6. Adding a new package

A tagged release cannot publish a package that does not yet exist on npm and
carry a trusted publisher, and npm documents those two in that order: "the
package you're configuring must already exist on the npm registry"
(`npm help trust`, npm 11.17). The workflows carry no npm token, so the first
record is made by hand, once.

That documented order is the supported one, and this procedure follows it. It is
not a claim about what the registry will refuse: #276 records `npm trust github`
succeeding for `@executablemd/web` while the registry still answered 404 for the
package itself. What that configuration then did through a real first tagged
publish was never established, so nothing here relies on it.

`components/BootstrapNpmPackage.md` is that procedure. It publishes an empty
`0.0.0-bootstrap.0` reservation under the `bootstrap` dist-tag, then configures
GitHub Actions as the package's trusted publisher with the values in §4's table.
It never publishes `latest` — the first tagged release does that.

The reservation is empty because nothing about it needs to be otherwise. It
exists to make the name resolvable so `npm trust` can be configured against it,
and an empty artifact carries no dependency, no entry point and no claim about
the package's contents for `latest` to inherit by accident.

It is not a workaround for a build that cannot run. A package declaring
`workspace:*` dependencies builds its siblings from the same checkout (§3), so
its first artifact can be built before any of them is published. That was not
true when this procedure was written, and the belief that it was is what made
the reservation look forced rather than chosen; #152 records the version of this
step that assumed it.

`0.0.0-bootstrap.0` is never a release version, so `publish-one.yml`'s
already-published guard never matches it: the first tagged release publishes its
own version normally and npm points `latest` at it. The `bootstrap` dist-tag
stays where it is.

1. Create its directory under `packages/` with a `deno.json` (name under
   `@executablemd`) and a `package.json` declaring its dependencies
   (`workspace:*` for internal siblings). The root `deno.json` covers it through
   the `packages/*` workspace glob, so membership needs no edit. Run
   `deno task gen:publish-workflow` and commit the regenerated orchestrator.
2. Reserve the name and install the trusted publisher, as an `@executablemd`
   scope owner on npm 11.15 or newer:
   ```sh
   npm login
   deno task xmd run README.md#Bootstrap --props-package packages/<name>
   ```
   `README.md#Bootstrap` is the entry point; it invokes
   `components/BootstrapNpmPackage.md`, which is also runnable directly. Naming no
   package reserves nothing, so the target composes into a whole-README run
   without reaching the registry.
   `<BootstrapNpmPackage.OneTimePassword />` asks for the code in a
   `<Form.Secret>`, which refuses a line break, and returns it under a declared
   pattern of exactly six ASCII digits. Core judges both as data, so no process
   starts and no command text holds the entry until it has passed. Anything else
   stops the run before any npm command receives it, and the refusal states the
   rule without the entered value or its length. Journals, verbose diagnostics
   and rendered output carry safe views of an accepted code; only the npm
   commands receive it, with its leading zeros.
   The wrapping TempDir still refuses partial continuation.
3. Create the package on jsr.io under the `@executablemd` scope and link it to
   this repository, **before** the first tagged release that includes it.
   `deno publish` fails for a package that does not exist on JSR, and the JSR
   job publishes the workspace as a unit — so one uncreated package fails the
   release for every package.

### What the document checks, and re-running it

The document verifies before it works, and renders what it verified:

- the operator is logged in, from `npm whoami`;
- npm is 11.15 or newer, from `npm --version`;
- `{props.package}` is a workspace member whose `package.json` and `deno.json`
  both exist and agree on an `@executablemd` name.

npm supplies those values and the document compares them, so a failure stops the
run before the registry is inspected, before the artifact exists, and before a
one-time code is requested.

The reservation artifact is written as Markdown rather than assembled by a
shell: `<File>` writes the `package.json` and `README.md` into a temporary
working directory, and `npm pack --dry-run` previews that exact directory before
anything is published from it. Every registry command — both reads and both
writes — is an `exec as="…"` block, so what it settled to, exit code and both
channels, is bound as a value: npm reports a package it does not carry by
exiting non-zero, and here that is an answer rather than a failure. The
comparison happens in the document and `<If>` selects what happens next, so what
the document decided is readable in what it rendered. That covers a refused
write as much as a 404: a publish npm rejects is reported in npm's own words,
where `silent` would have hidden both channels and left an exit code with the
reason discarded.

No read decides whether to publish. A read is a claim about a moment that has
passed, and npm accepts a write before its package reads report it — so a
reservation a read finds missing may have been made since, and one it makes may
not be visible yet. Both failure modes were observed bootstrapping a
package: a completed run reported as failed because the read
back still answered 404, and the re-run that followed planning a publish for a
version that already existed. The placeholder is therefore always offered, and
npm's answer settles it. npm 11.17 asks the registry for the package's versions
with `preferOnline` before uploading anything and refuses over one it already
carries with an uncoded error carrying `You cannot publish over the previously
published versions: <version>` (`lib/commands/publish.js`); a registry that
answered that check staler than itself refuses the upload instead, as
`EPUBLISHCONFLICT`. Either is the answer "already reserved", from the party that
decides it. Any other refusal is a failure and is reported as one.

The reads that remain are guards, not decisions. A package carrying real
versions is not one to offer a placeholder to — a mistyped `--props-package` is
how that happens — so the versions and dist-tags are read before the code is
requested and again after it, and either read refuses. Neither selects what
happens next.

The one-time password is requested after the preview succeeds and before the
trusted publisher is read. `npm trust list` needs a code to answer at all: npm
makes a package's trusted publisher readable only to someone who could change
it, so what a package already trusts cannot be established without one. Every
run that gets past the version reads is therefore asked for a code — including a
re-run against a package that is already reserved and already trusted, which
reads, reports the end state, and writes nothing. The artifact is built on every run, because
every run offers it — the preview shows what will actually be attempted.

Nothing reads the package back to confirm it. Each write already answered, and
that answer came from the party that decides it, so a package read could only
disagree with what just happened. What is read back is the trusted publisher,
which npm serves from an authenticated path rather than the packument cache and
which answered truthfully while the package reads were still behind — it carries
the id that revokes the configuration, which the document prints.

Re-running is safe, and the two halves are skipped independently:

- a package already at `0.0.0-bootstrap.0` is offered the placeholder again and
  npm refuses it, which is how the run learns the reservation stands;
- a trusted publisher already matching §4's table exactly — GitHub Actions,
  `taras/executable.md`, `publish-packages.yml`, `npm-publish`, and publish as
  its only permission — is not created again.

Neither half is repaired. The registry "only supports one configuration per
package… If you attempt to create a new trust relationship when one already
exists, it will result in an error" (`npm help trust`, npm 11.17), so a
configuration that differs from §4's table stops the document, which reports
what it found and revokes nothing; replacing one is a deliberate
`npm trust revoke` by a scope owner, and the document prints that command with
the trust id it read. A version other than `0.0.0-bootstrap.0`, or a `bootstrap`
dist-tag pointing elsewhere, stops it the same way.

The version refusal happens before the code is requested; the trust refusal
happens after it, because the answer it turns on cannot be read without one.
Neither writes: the trusted publisher is read before the placeholder is
published, so a refusal leaves the registry exactly as it was. The versions are
read a second time after the prompt, because the operator is away generating a
code while they can change. The trusted publisher is not — its one read already
happened after the code, with only this document's own placeholder written
since, so a second read would have no away-time to cover. A publisher configured
in that gap makes `npm trust github` fail, which the run reports rather than
replaces.

## 7. Recovery

Re-run failed jobs on the tag's own workflow run. Publishing skips an
already-published version, so re-runs and re-tags of hand-bootstrapped
versions succeed. This holds per package on both registries: npm's guard runs
per `publish-one.yml` call, and `deno publish` filters already-published
workspace members individually — so a rerun after a partial publish picks up
only what is missing. No dispatch path publishes outside a tag.

A rerun of the `release` job verifies and attests the same promoted artifact
again — the run keeps it — and the release cannot publish until that
attestation succeeds. A rerun of a failed build job rebuilds that target and
reassembles the set, so the bytes the rerun publishes are the ones it just
verified. The guarantee is that the released
digest carries valid provenance from this repository, not that it was attested
exactly once — GitHub accepts more than one attestation for a subject, and
verification is satisfied by any valid one.

A rerun of a failed npm job publishes the bytes the first attempt would have,
because it reaches the same `bun-npm-rehearsal` artifact. Which run it reads
depends on how the rerun was started, and both answers are the same run:

- **Rerunning failed jobs** leaves the succeeded `version` job alone. Its
  outputs persist, so the retried calls receive the run id it already reported
  — the gate does not observe anything a second time.
- **Rerunning all jobs** runs `version` again, which observes the release run
  afresh. It selects on tag, commit, event and success, and a rerun of
  `release.yml` keeps its own run id, so a second observation of a released tag
  names the run the first one did.

Each of those windows closes, and they close for different reasons. GitHub
allows a run to be re-run for 30 days after it completes, which bounds every
rerun above — the npm jobs, the `release` job and the rehearsal's own build and
consumer jobs alike. `bun-npm-rehearsal` is retained for 30 days on a production
tag build to match that window, so inside it the bytes are there whenever a
rerun is possible at all (§15). A dispatched rehearsal keeps its copy for seven
days, because it publishes nothing.

**When the verified bytes are gone or the rerun window has closed, stop.** The
download fails and no package publishes, which is the refusal a missing artifact
is owed. Do not rerun `release.yml` on a published tag to replace the artifact:
that run also re-runs the jobs that build, verify, attest and upload the
executables, and it would overwrite the binaries and `checksums.txt` already
attached to a published release with bytes nobody asked for. A retry of a
package job never had any power over those binaries and must not be given one
by that route. What is left is **§2's procedure, unchanged**: bump the manifests
to a new version, merge, and publish a new draft release. Partial publication is
safe to leave behind — npm's per-package guard and `deno publish`'s per-member
filter mean the version that did publish stays published and a fresh version
publishes normally — and §2 is the only supported way to put the missing
packages on the registry.

Nothing here lets a package republish a version npm already carries, and nothing
here replaces a released binary. Both of those are properties of the tag that
produced them; a release that cannot be completed is superseded, not repaired.

## 8. Preparation, build isolation, and release verification

A build installs nothing: `deno task build` and `scripts/compile.ts` run under
node-modules and cache modes
(`--node-modules-dir=none --cached-only --frozen`) that cannot create, relink,
or fetch, and refuse on an unprepared worktree (`scripts/preflight.ts`). The
published executables are built by `scripts/build-bun.ts`, which installs
nothing and refuses an unprepared Bun checkout for the same reason (§10).
`scripts/tests/publish-workflow-membership.test.ts` asserts the Deno isolation
flags on the shared compile command, asserts that no workflow names the `xmd`
entrypoint on a
`deno compile` line of its own, asserts that the one workflow building the
published executables names `scripts/build-bun.ts` and nothing else, asserts
that preparation precedes building in `bun-release-rehearsal.yml` — the one
workflow that builds anything — asserts that the workflow which publishes the
binaries compiles nothing and that the workflow which publishes the packages
builds nothing, and keeps the per-invocation flag scan for every *other*
entrypoint a workflow compiles.

Preparation comes in two kinds, and only one of them is anybody's routine.
**Host preparation** — `deno task deps`, and `deno task setup` around it — caches
what the machine it runs on needs, prepares the generated modules (§11–§14), and
is what a developer and every ordinary CI job runs. The native `standalone-bun`
rows are the exception: they receive generated modules and run [a dependency
phase of their own](#the-native-dependency-phase). **Target preparation** —
`deno task deps:target <target>` — caches the *selected target's* dependency
graph, whether or not that target happens to match the runner's own platform,
and exists for `verify:clean`'s representative target and for any other caller
compiling for a platform it is not running on.
A local setup never performs it, so it never downloads five platforms'
packages.

Target preparation exists because `deno compile --target` resolves the npm
packages of the platform it
compiles *for*, which host preparation never cached — measured, a
`x86_64-unknown-linux-gnu` compile on a host-prepared tree fails on
`@msgpackr-extract/msgpackr-extract-linux-x64`. A cross-target compile therefore
runs `deno task deps:target <target>` between host preparation and the
compile. That step is `deno install --entrypoint --node-modules-dir=none
--frozen` with the target's OS and architecture: it populates the Deno
cache and neither replaces nor relinks `node_modules`. A release needs none of
it: each executable is built on its own native runner, where the target is the
host. The target-to-platform
mapping is contractual and lives in `scripts/lib/release-targets.ts`;
`scripts/tests/release-targets.test.ts` holds it to the build matrix by exact
set equality, checks the preparation argv per target, requires the canonical
compile to keep
`--target`, `--cached-only`, and `--frozen`, requires the documentation smoke to
precede every candidate's upload, and holds the tag workflow to calling the
rehearsal, verifying the promoted checksum set, and attesting before it
publishes.

`deno task verify:clean` exercises that same sequence against a prepared clone,
offline, for the representative `x86_64-unknown-linux-gnu` — proving `deno task
build` and the canonical cross-target compile fetch nothing and change neither dependency
layout nor the lock, and that target preparation itself leaves the host tree and
lock untouched. It closes with the concurrent interference proof (`deno task
verify`): `deno task build` running while Deno, Node and Bun resolve and read
through the same `node_modules` (including `rehype-sanitize` under Deno) and
import the prepared `packages/core/generated/markdown-boundary.ts` module,
followed by one comparison of tracked files, `node_modules` and `deno.lock`. It
runs no application suite — those are the dedicated CI jobs `green` requires
(AGENTS.md, #546).

Host preparation is `deno task deps`, which owns `node_modules/`, the cached
module graphs, and the prepared generated modules (§11–§14). Every job that
builds, packages or publishes the workspace through Deno runs it first:

- **`ci.yml`'s `lint` job**, before `pnpm install`, the Node-graph typecheck,
  the publish-workflow freshness check and lint.
- **`ci.yml`'s `test-deno` and `test-deno-planned` jobs**, before typechecking
  and running the Deno shards.
- **`ci.yml`'s `test-node` and `test-node-planned` jobs**, before `pnpm install`:
  `deno task deps` prepares the generated modules and rewrites `node_modules`
  into Deno's layout, so pnpm's install runs after it to establish the Node
  layout.
- **`ci.yml`'s `test-bun` and `test-bun-planned` jobs**, before `bun install` and
  the Bun shards.
- **`ci.yml`'s `standalone-bun-inputs` job**, whose generated modules every
  `standalone-bun` row compiles into the standalone Bun executable (§10).
- **`ci.yml`'s `jsr` job**, so the dry run validates the prepared workspace that
  the release uploads.
- **`ci.yml`'s `smoke` job**, through `deno task setup` before running the
  README's Build target.
- **`publish-packages.yml`'s `jsr` job**, generated from
  `scripts/gen-publish-workflow.md` and held by
  `scripts/tests/publish-workflow-generator.test.ts` to run `deno task deps`
  before `deno publish`.

CI and release preparation run `scripts/ci-prefetch.sh` in the same preparation
step before invoking `deno task deps` or `deno task setup`. The script runs
`deno task --frozen --eval true` and repeats it once after an ordinary failure.
It does not repeat after signal termination. This is where Deno can first fetch
npm packages, before a task's script starts. Both attempts print their output;
a second failure stops the step. Subsequent preparation and checks run once.
Contributor setup commands do not run the prefetch.

`ci.yml`'s `smoke` job is where every compiled-binary property is proved,
because each one depends on `deno compile` having kept something:
`scripts/smoke-foreground.ts` for a foreground command's live output and exit
status, `scripts/smoke-loaded-copy.ts` for a declaration crossing into the
bundled engine, `scripts/smoke-fetch.ts` for `<Fetch>` — a core component
resolving from the module graph, requesting through the contextual Fetch
adapter, and binding a detached response, against a loopback server the script
owns — `scripts/smoke-run-composition.ts` for repository composition, and
`scripts/smoke-documentation.ts` for packaged component documentation.
The first four run their assertions from
`scripts/lib/compiled-smoke-journeys.ts`, which the standalone Bun
suite (§10) runs against its own executable.
`scripts/tests/ci-workflow.test.ts` holds the job to naming them, so removing a
script is not a proof silently withdrawn.

`scripts/lib/staged-write.ts` publishes generated modules through
`replaceThroughStaging()` — staged beside the target under a name carrying a
UUID, then renamed over it — so a concurrent preparation cannot delete another's
staging, a cancelled one waits for its own in-flight write before removing it,
and a reader sees either every old byte or every new one.
If publication fails and removing its staging fails too, the first failure
remains the reported error. Cleanup names the staging path without printing
command options or the environment. A failure while reporting that cleanup
cannot replace the publication failure.

`@executablemd/web` carries no generated browser bundle; callers supply their
own HTML and declared same-origin assets to `livePage()` or `usePageServer()`
([specs/web-form-spec.md](web-form-spec.md)).

### What a release must publish for `xmd upgrade`

`xmd upgrade` installs a published release into a standalone binary
([`xmd upgrade`](./upgrade-command-spec.md)), so what a release publishes is
also what a self-upgrade depends on:

- `packages/cli/src/release-targets.ts` owns the platform, architecture, target
  triple and exact artifact name of every published target. The build matrix in
  `bun-release-rehearsal.yml` and `scripts/lib/release-targets.ts` are held to
  that one table by
  `scripts/tests/release-targets.test.ts`, so the release and a self-upgrade can
  never choose different artifacts. The `release` job re-derives the admitted
  set from that same table at the tag before it attests or publishes, so an
  artifact the table does not name reaches no release.
- Every published target has exactly one artifact, named exactly as that table
  names it, `.exe` included for Windows.
- `checksums.txt` carries exactly one SHA-256 entry per artifact, in GNU
  `sha256sum` format, whose filename is the artifact's exact basename.
- A release is not a valid self-upgrade source until every artifact and the
  checksum set are published. `release.yml` publishes the verified
  `checksums.txt` with the binaries in the same step, and
  `fail_on_unmatched_files`
  refuses a partial set.
- A missing artifact for the current target, or a checksum set that does not
  name it exactly once, fails the upgrade closed. There is no fallback to
  another target, another release, or an unverified download.

## 9. Packaged documents (`@executablemd/cli`)

A document-backed command executes first-party Markdown through the ordinary XMD
engine rather than a TypeScript implementation. A package declares which Markdown it
ships by putting it in `src/documents/`; every other Markdown under `src/` —
test documents, scenario fixtures — stays out of the product. `xmd plan` is
the first such command, and it ships two: the checked-in Markdown is the
deployed artifact and the single source of truth, not a generated string mirror
of one.

- `packages/cli/src/documents/Plan.md` is the packaged `<Plan>` Component, which
  owns the Plan authorship workflow —
  every Prompt, the checking and repair loop, the review, the revisions, the
  approval and every ending. It is the public `<Plan>` component, so an ordinary
  document reaches the same bytes the command does.
- `packages/cli/src/documents/plan-command.md` is the command's root, and only
  its adapter: it projects the request into `<Plan>` and returns what comes
  back.

There is one Component source, and neither a generated TypeScript copy of it nor
a second Markdown implementation exists. That is what makes "the same workflow, whichever surface
asked" a fact about the file rather than a claim about two of them.

`xmd upgrade` is the second such command, and
`packages/cli/src/documents/upgrade-command.md` is the streaming text root it
executes. It ships through the same directory-wide mechanism and is read through
the same package-relative lookup; nothing about it is special-cased.

The command locates it from its own module URL — never from the contextual
working directory, and never through the component search path. Both are
answerable by whatever directory a person is standing in, and which Component the
command runs is not a thing a repository file may decide.

Every build therefore keeps the asset beside its module, at the same relative
path:

- **source checkout** — the file as committed;
- **`deno compile`** — embedded by one `--include packages/<name>/src/documents`
  per package, named once in `scripts/lib/compile.ts` and therefore present at
  every compile site (§10);
- **npm** — copied into `esm/`, at the same package-relative path, by both
  package builders: the Bun packer a release publishes from (§10) and the dnt
  build (§3). Either emits the module graph and nothing else, so an asset no
  TypeScript imports is absent from the published package unless the build
  copies it. That failure is invisible under Deno and reaches only Node and Bun.

A missing asset fails loudly, naming the path it looked at, rather than
selecting different behavior.

The checks that hold this together, each proving a different build:

- `packages/cli/tests/packaged-document.test.ts` reads the document from a
  temporary working directory and compares it to the committed bytes. It runs
  under Deno, Node and Bun, which is what makes it evidence rather than one
  runtime's opinion.
- `scripts/tests/cli-npm-bin.test.ts` builds the real package, asserts every
  emitted `esm/src/documents/` asset is byte-identical to the source, checks
  that the emitted core and runtime manifests publish `./api` and that the
  module behind it was emitted, checks that the emitted core manifest declares
  no Agent dependency while a Node consumer outside the checkout imports
  `@executablemd/agent/api` and `@executablemd/agent/host` by package name and
  receives the source entrypoints' exports, runs the built bin with a `--plugin` an operator
  would write, and then asks the built bin — from a directory that is not the
  package — which Plan `<Plan>` Component source it would let a document write. The answer carries the
  origin and the SHA-256 of those bytes, so a build that shipped different ones, or none,
  answers differently here rather than at a person's first `xmd plan`.
- `scripts/tests/plan-component-compiled.test.ts` asks the same question of the
  compiled binary, which has no checkout to fall back to. It runs in the `smoke`
  job, beside the other suites whose subject is `dist/xmd`.
- `scripts/tests/plugin-compiled.test.ts` asks the binary to load a module that
  is *not* embedded in it — an operator's `--plugin` — from a directory that is
  not the checkout. A binary with no `node_modules` and no module graph to add
  to either loads an external ESM module and runs it, or it cannot, and nothing
  else can tell. It checks the default bundled Git vocabulary and confirms
  that selecting an external Plugin adds its vocabulary. On pull requests
  and pushes to `main`, CI runs it in the Linux
  `smoke` job against the `dist/xmd` produced by the README Build target.
- `scripts/tests/bun-standalone.test.ts` registers the cases of both suites
  above, from `scripts/tests/support/`, against the Bun executable it builds.
  The comparisons with source run the Bun entrypoint there. The case that needs
  a terminal runs on POSIX.
- `scripts/tests/packaged-document.test.ts` holds the canonical compile inputs
  to the document *directories* that exist and are not empty, because which
  packages ship documents is the one thing no build discovers for itself.

Adding another packaged document to a package that already ships one needs no
build change at all: `build-npm.ts` copies the directory and the canonical
inputs name it. A package that ships its *first* document adds one entry to
`PACKAGED_DOCUMENTS` in `scripts/lib/compile.ts`, which
`scripts/tests/packaged-document.test.ts` enforces.

## 10. Canonical compile inputs

The imported prepared Claude module travels through the canonical graph for every target; no whole producer tree or archive is included (§11). The prepared terminal runtime's modules travel the same way, and its notice is one named include (§12). The prepared Ghostty module and
its notice travel through the same compile inputs (§14).

A compiler embeds what the asset list names and nothing else, and reports no
omission: the binary compiles, runs, and fails at the moment a person asks it
for the asset that was left out. Three sites build the `xmd` entrypoint —
`deno task build`, `verify:clean`'s release phase, and the native Bun build
every release target runs (§15) — and while each carried its own copy of the
list they disagreed. The release's
copy named no `components.md`, so every published binary through v0.12.0 lists
every component and answers `xmd syntax TempDir` with a missing-asset error;
`verify:clean`'s copy also omitted `packages/cli/src/documents`, so it proved a
binary narrower than the one a release published.

`scripts/lib/compile.ts` is therefore the one source. It owns the entrypoint,
the flags, and every embedded asset, in three lists that differ in how they are
maintained:

- `EMBEDDED_PACKAGES` — a whole package the binary executes Markdown out of.
  **Empty**, and not because no Plugin ships. `@executablemd/git` is bundled,
  but it is *statically imported*, so its module graph is already part of the
  program the binary contains and its documentation asset travels through
  `PACKAGED_DOCUMENTATION` below. An entry here is for a package the binary
  executes Markdown out of without importing; naming one nothing imports would
  embed bytes no code can reach.
- `PACKAGED_DOCUMENTS` — each package's `src/documents/`, embedded whole (§9).
- `PACKAGED_DOCUMENTATION` — each package's `components.md`, named individually
  because the directories they sit in are package source, and embedding those
  whole would carry the TypeScript into the binary a second time.
  The Agent components' file is `packages/agent/src/components.md`. It moved
  with them out of `packages/core/src/agent/`, and its prose still documents
  the `@executablemd/core` origin they register under. `scripts/build-npm.ts`
  copies the same `src/components.md` into the Agent npm package.

`compileArguments()` builds the complete argv from them and refuses an unknown
`--target` before anything is spawned. `scripts/compile.ts` is the command a
task or a workflow invokes; it supplies only `--output` and an optional
`--target`, and refuses an argument it does not define, because a silently
dropped `--target` would compile the runner's own platform and upload it under
another platform's artifact name. `verify:clean` builds the same argv from the
module directly, since it spawns its phases inside a clone of `HEAD`.

The lists partition the assets rather than overlapping. A whole entry in
`EMBEDDED_PACKAGES` would already carry every `src/documents/` directory and
every `components.md` nested inside it, so those are **not** added to the
individual lists as well: naming either individually would compile the same
bytes twice while reading as the coverage the whole-package entry already
provides.

`scripts/tests/packaged-document.test.ts` walks the repository for both
discoverable kinds and holds the lists to what it finds in **both** directions —
a missing entry ships a binary without its asset, a stale one embeds nothing
while reading as coverage, and a redundant one is rejected against the
whole-package entry that already covers it.

### npm tarballs for a Bun rehearsal

From a separate checkout prepared with Bun, run:

```sh
bun --no-install --no-env-file scripts/build-npm-bun.ts 0.16.0 /path/to/new-directory
```

Use the version declared by the workspace. The command checks both manifests
for every publishable member before emitting packages. The destination must
be a new directory outside the checkout with an existing parent. It receives
the complete set in its tarballs/ subdirectory after all packages build and pack
successfully.

TypeScript runs under Bun and emits ESM and declarations from each member's
public exports and bin entry. A bin's source names its interpreter on its first
line, and the packer keeps that line and refuses a bin without one: `xmd` names
Bun, which a POSIX link and a Windows shim both read. The package includes the runtime modules
behind supplied declarations, the packaged Markdown and notices, and the
repository license. Workspace dependencies stay external and carry release
version ranges. Builds use the prepared dependency graph. Packing disables
lifecycle scripts.

Verify the tarballs in a separate Bun consumer:

```sh
bun --no-install --no-env-file scripts/verify-npm-bun.ts 0.16.0 /path/to/new-directory/tarballs
```

The verifier requires the exact workspace package set and installs it with
local overrides. It checks the installed names and versions, typechecks and
runs a consumer of the public exports, then runs the installed CLI to check
its version, document execution and packaged Plan help. Every launch of the
installed CLI starts `node_modules/.bin/xmd` itself, with Bun and no Node on
`PATH`, so a bin that named Node would not start.

The overrides let installation succeed whatever ranges the packages declare, so
the verifier also reads every installed manifest. Each carries the dependencies
its source declares, names workspace siblings as `^<version>` and contains no
`workspace:`, `file:` or `link:` range. Core declares no Agent dependency. The
Agent package exports `./api` and `./host` alone, and a consumer importing them
by package name receives every name the source entrypoints export.

The release rehearsal adds `--carried-archives` to this verifier. That mode
installs the carried Claude and Codex archives through the installed CLI and
checks their capabilities and saved-session continuation. It needs the package
registry for their dependencies, so the pull-request standalone job runs the
ordinary installed consumer without that mode. Its separate offline executable
proof still denies outbound network access.

The installed core and runtime packages export `./api` from `esm/api.js`, and a
consumer importing each by package name receives every name its source
entrypoint exports. From a directory outside the consumer, the installed CLI
runs a document with `--plugin` naming a Plugin module by path: the module
loads, its install runs for the `run` command, and the document renders.

A consumer imports core's `./host/bun`, `./host/deno` and `./host/node` together
under Bun, and [no component module loader is
installed](executable-mdx-spec.md#512-function-components). After it installs
Bun's explicitly, core executes `<Typed />`, a TypeScript component in a
directory outside both the checkout and the consumer, and renders the text its
relative helper exports. Every core and durable-streams module the consumer
imports resolves inside its own `node_modules`.

`@executablemd/git/api` exports the same names as its source entrypoint, from
`esm/api.js`. Its declarations include `RepositoryApi`, `GitApi`, `GitQueryApi`
and `RepositoryContextApi`, which a consumer typechecks against, and neither
`RepositoryCompositionApi` nor `GitCompositionApi`. Four exported constants
carry the exact identities of the Git host, issue, issue tracker and pull request
Apis. `Git`, `GitHost`, `GitQuery`, `IssueApi`, `IssueTrackerContext`,
`PullRequestAPI`, `Repository` and `RepositoryContext` are each a separate copy
from the source tree's with the same operations. Middleware installed through
either copy answers a call made through the other, and middleware installed
through a third Api minted under the exact identity answers both. Middleware
under the former `executablemd.workflow.composition.git` identity intercepts
nothing: `Git`'s `push` reaches its own refusal.

The installed CLI carries the whole [prepared terminal
runtime](#12-prepared-terminal-runtime-executablemdcli): its 21 files and no
others, byte for byte as prepared, with the declarations under `types/` and the
runtime modules and notice under `esm/`. The Ghostty notice arrives unchanged
too. The package declares no external tty dependency and contains no terminal
producer input. Under Bun, the installed module measures two texts that the
published engine gave one width as 57 and 91 columns, and decodes `a` as a
`keydown`. A consumer of the shipped terminal declarations typechecks, as do the
CLI's own declarations that import them.

From a directory outside the consumer, the installed CLI's `syntax --json` lists
`<Plan>` once, with the SHA-256 of the source tree's `Plan.md`, and lists none of
the private components it is built from. It lists the protected `<Syntax>` and
`<Evaluate>` once each, with their `@executablemd/core` origin, forms, text
return and descriptions.

Also from outside the consumer, the installed `syntax Prompt` prints exactly what
the source CLI prints under Bun, which covers the documentation the Agent package
ships. `plan --run` exits 1, prints nothing to stdout and answers with [its
migration](plan-command-spec.md#what-the-command-removed). The installed
`Plan.md`, `plan-command.md` and `upgrade-command.md` have the source tree's
bytes. `upgrade --status` exits 1 after printing its heading and says that npm
manages the installation: the package's bin is the [npm
entrypoint](upgrade-command-spec.md#which-installations-can-self-upgrade).

From another such directory, the installed CLI runs as
`run - --raw`, reading a program from a pipe to end of file. A complete program
exits 0 and prints its text with no `ERROR`. A program with a stray `<Else>` on
its third line exits 1, and its diagnostic on stderr names `(<stdin>:3:1)`.

The installed CLI relaunches through the module its bin links to. A document
prints that module from the running CLI's own command, and the same bin answers
one credential request as [the helper Git
starts](git-spec.md).

From one more such directory, the installed CLI runs two of the source
tree's scripted documents with `test`. Each exits 0 and prints no
`ERROR`. `smoke-test/test-agent` prints both scripted reviews and the approval its
nested `host="run"` document returns, which the package reaches by relaunching
itself as the `test-agent` worker. `smoke-test/plan-information` answers a
read-only information request and prints the approved program. Nothing runs that
program: the working directory holds no `planned.txt` afterwards.

The installed CLI holds a conversation with Claude and with Codex through the
[archives it carries](acp-client-spec.md#adapter-snapshots), each in a new home
whose path has a space and with Bun and no Node or npm on `PATH`. The provider
executables are scripted. For each provider:

- a document that asks for no agent creates no `~/.xmd/adapters`;
- an unreachable registry refuses the turn, names the provider and leaves
  `~/.xmd/adapters` empty;
- the next turn installs the one digest the source tree pins, prints nothing to
  stderr and saves the released command and vector;
- with the registry unreachable, a session saved without a vector and then the
  same session with one each continue under the same identity; and
- the archive it installed, started by the installed package's own launcher,
  signs in, passes on an MCP server, lists and runs a slash command and replays
  an earlier exchange. A `.env` and a `bunfig.toml` beside it have no effect.

`scripts/tests/bun-source-archives.test.ts` holds the source entrypoint to the
same journey.

The verifier also proves the query engine arrives: the installed core declares
the exact version the workspace pins, resolves that version and keeps the
dynamic import that loads it. The installed CLI then runs [the query
document](testing-spec.md#the-query-document-on-bun) from a directory holding
nothing else, with no `yq` on `PATH`. Only two things use the registry to resolve
external dependencies: installing the packages, and the installed CLI installing
an archive.

`ci.yml` runs both commands on the Linux x64 row of `standalone-bun`, on pull
requests to `main` and on pushes to it. The row clones `GITHUB_SHA` into runner
temp, prepares that clone with `scripts/setup-bun.ts`, packs the version the
clone's CLI manifest declares and verifies those tarballs. Its own checkout
cannot pack them: it runs only [the dependency
phase](#the-native-dependency-phase) and records no prepared state. CI uploads
none of these tarballs, and no release uses them.

The rehearsal workflow uploads the verified tarballs as `bun-npm-rehearsal`, and
those are the artifacts a tagged release publishes (§3). Each is named for the
package it carries: the published name without its leading `@`, its `/`
flattened to `-`, then the version — `@executablemd/core` at `0.16.0` is
`executablemd-core-0.16.0.tgz`. That is the packer's own naming, which is why
the publish job can select one package's tarball out of the set by name alone,
and why it reads the manifest inside to confirm what the name claims.

### The standalone Bun build

`scripts/compile-bun.ts` compiles `packages/cli/src/bun-compiled.ts` into an
executable that carries Bun, for the host it runs on. It is the host command: no
release job runs it, and `deno task build` is unaffected. A release reaches that
same entrypoint through `scripts/build-bun.ts` on each target's native runner
(§3, §15).
It supports two mutually exclusive checkout layouts and refuses mixed state,
symlinked roots, or unprepared checkouts before importing Effection:

- **Legacy Deno-prepared route** (`bun scripts/compile-bun.ts [--output <path>]`):
  selected only when `node_modules/.xmd-prepared` exists as a directory with no
  Bun layout (`node_modules/.bun` or `node_modules/.xmd-bun-prepared.json`).
  Preserves the Bun 1.5.0 version floor, `assertPrepared` diagnostics and
  direct `compileBun` invocation.
- **Separate Bun-prepared route**
  (`bun --no-install --no-env-file scripts/compile-bun.ts [--output <path>]`):
  selected on a Bun layout. Requires valid fixed readiness
  (`node_modules/.xmd-bun-prepared.json`), validates documentation,
  and compiles through staged same-filesystem atomic rename without unlinking
  any existing target first. An absent or invalid Bun record never falls back to
  the Deno route.

Default output is `dist/xmd-bun` (`dist/xmd-bun.exe` on Windows, appending
`.exe` once when absent). Outputs inside the checkout are restricted to `dist/`
and refuse Deno/release destinations (`dist/xmd`, `dist/xmd.exe`, and release
artifact names), symlinked `dist/`, and external symlink aliases pointing back
into protected state.

#### Preparing a separate Bun checkout and building offline

A separate fresh LF checkout needs only Bun 1.5.0 as its JavaScript toolchain
(plus Git, tar, native compilers, `rustup` and `ps` where local producers run).
Contributor worktrees remain on `deno task setup`.

```sh
bun --no-install --no-env-file scripts/setup-bun.ts
bun --no-install --no-env-file scripts/compile-bun.ts --output dist/xmd-bun
bun --no-install --no-env-file scripts/build-bun.ts
```

On receiving hosts, pass `--from <dir>` to `scripts/setup-bun.ts`. Every new
guarded Bun command requires `--no-install --no-env-file` on `process.execArgv`,
refuses conflicting auto-install, preload, config or preboot environment
overrides, and runs cold built-in preflight before dynamically loading
Effection.

1. **Fresh-tree setup and invalidation first.** `scripts/setup-bun.ts` owns one
   idle disposable checkout and never replaces or repairs an existing
   `node_modules` tree. After argument, launch-flag and checkout-root checks
   (ruling out Deno's `node_modules/.xmd-prepared` without mutating it), its
   first mutation unlinks the regular file `node_modules/.xmd-bun-prepared.json`.
   Repeating setup in an already-installed Bun checkout therefore invalidates
   the old certificate and refuses, directing the operator to start in another
   clean checkout. Pre-existing generated directories are also refused.
2. **Host verification and transfer admission.** `scripts/lib/bun-host.ts`
   confirms exact Bun 1.5.0, supported native target triple, glibc on Linux, and
   non-translated hardware execution on macOS and Windows. Producer and receiver
   roles follow one host table:

   | Native target | Claude | Markdown | tty | Ghostty | Executable |
   | --- | --- | --- | --- | --- | --- |
   | `aarch64-apple-darwin` | local | local | local | local | local |
   | `x86_64-apple-darwin` | local | transfer | local | local | local |
   | `x86_64-unknown-linux-gnu` | local | local | local | local | local |
   | `aarch64-unknown-linux-gnu` | local | transfer | local | local | local |
   | `x86_64-pc-windows-msvc` | local | transfer | transfer | local | local |

   On receiving hosts, `scripts/lib/bun-transfer.ts` admits `--from <dir>` before
   installation. Packets are produced on a trusted Linux x64 or Apple silicon
   checkout by `scripts/bun-transfer.sh <REV> <sender-target> <producer-mode> <markdown|markdown+tty> <OUT>`
   (`bun-1.5.0` on either self-producing host, or `deno-2.9.6` on Linux x64
   alone). The packet contains only `receipt` (ASCII LF: `xmd-bun-inputs-1`,
   full commit, full tree, sender target, producer mode, sorted SHA-256 lines),
   `markdown-boundary.ts`, and (for Windows) the 21 regular files under `tty/`.
   Ghostty is never carried in transfer packets: setup fetches and verifies the
   pinned upstream release directly on every host (§14).
   Admission verifies receipt format, trusted sender, local Git `HEAD` commit
   and tree without replacement objects, raw tracked bytes against that tree,
   and local recipe hashes without evaluating received TypeScript.
3. **Single workspace install and sequential producers.** After lock, manifest
   and root config validation (`bunfig.toml`, `.npmrc`, no alternate Bun lock or
   config), setup runs one `bun install --frozen-lockfile --ignore-scripts --linker isolated`
   in a clean private environment through a joined child that stops on
   `SIGINT`/`SIGTERM` before comparing `bun.lock`. It immediately validates the
   isolated store layout and §10 direct package identities before importing
   Effection, then runs Claude (§11), Markdown (§13), tty (§12) and Ghostty (§14)
   in order.
4. **Readiness publication and offline builds.** After rechecking fixed inputs,
   installed layout and fixed outputs, setup publishes
   `node_modules/.xmd-bun-prepared.json` last via `replaceThroughStaging()`.
   `scripts/build-bun.ts [--output <path>]`
   and Bun-routed `scripts/compile-bun.ts` run completely offline: full build
   validates documentation first and compiles to a unique same-filesystem
   sibling renamed once over the target. On failure or cancellation, prior
   complete executables remain intact and a failed setup leaves no valid
   readiness certificate.

`scripts/verify-clean-bun.ts` proves this sequence for a commit in a disposable
clone ([testing spec](testing-spec.md#verify-a-commit-from-a-clean-bun-checkout)).

`ci.yml`'s `standalone-bun-inputs` job runs on `ubuntu-24.04`, verifies Deno
2.9.6, and uploads `bun-markdown` and `bun-markdown-tty` alongside
`standalone-bun-inputs`. After the existing suites, every `standalone-bun` row
downloads its matching packet (for the three receiving rows) and runs
`scripts/test-bun-setup.ts` in a separate disposable checkout within 35 minutes,
proving cold refusal, fresh setup, transfer admission, fixed drift
refusal, offline builds and binary behavior without mutating the reference row's
supplied Linux modules.
The Windows row launches the proof from PowerShell, as it does the standalone
cancellation suite. The cancellation check requires the temporary
process-control helper directory to be removed.
After the proof, the Linux x64 row [packs and verifies the npm
tarballs](#npm-tarballs-for-a-bun-rehearsal) within 20 minutes, in a disposable
checkout of their own.

It embeds `EMBEDDED_ASSETS`, so both builds carry one list. Bun bundles every
module into one, which would give each the same `import.meta.url` and send every
`components.md` lookup to one address. The build states each module's repository
path in place of that shared URL and embeds each asset at its repository path, so
the lookup in §9 is unchanged. Those paths resolve from the entry's URL, so the
build's entry is a module of its own at the repository root.

It builds with Bun 1.5.0 or later. An executable an earlier Bun compiles runs,
but an eval block that uses an import fails in it.

The executable reads no `.env` and no `bunfig.toml` from the directory it is run
in. It does read `package.json`, because a selected Plugin's packages resolve
through their manifests.

`scripts/tests/bun-standalone.test.ts` builds it and runs it from a temporary
directory: eval blocks against the source entrypoint, packaged documents and
documentation, the compiled Plan and Plugin cases (§9), a build with the
documents left out, help, formatting, a Plugin, a worker relaunch, a failing Markdown test with its progress and saved journals, a
declaration made by a separately loaded core, one `<Fetch>` against a loopback
server, [the documentation smoke's checks](#the-documentation-smoke), [the query
document](testing-spec.md#the-query-document-on-bun), the [documents the `smoke` job runs
directly](testing-spec.md#direct-smoke-steps-on-standalone-bun), and on POSIX a
command's output arriving while it runs, a failed command
ending the run, and repository composition with its contended and released
checkout lock and a push to a local origin,
reopened REPL sessions covering mounts, files, issues, pushes, pull requests,
managed Repositories and local Git, and two Codex documents in one named
session that the executable answers for itself against a compiled script of the
host CLI, with nothing materialized under `~/.xmd/adapters`. Claude is answered
the same way, and a Claude turn retains its exact usage in the journal a run asked
for and nowhere when it asked for none
([testing spec](testing-spec.md#claude-smoke-scripts-on-standalone-bun)). Two further rows
ask whether an invocation that owns subprocesses returns. An ordinary run comes
back once the command it owns has exited and both the standard output and the
standard error it handed on have ended with it. The boundary is those two
streams rather than the descendants holding them, so a descendant that closes
them and keeps running leaves the run free to return. The row holds the standard
output open: the command's own child inherits it, outlives the command and
writes to it, and the line is inside the capture the document delimits around
what the command settled with — not the copy the run forwards as each chunk
arrives. An interrupted run returns through its own interrupt status, with the
whole process group it owned gone and its command stopped where it stood. Both
read process groups and process state, so they run on POSIX; Windows owns a
child through the addon below, which the row that gives up on a command covers
there. No runtime is on the executable's `PATH`, its package cache is empty and
its registry is
unreachable. Reading any document runs the WebAssembly boundary module (§13), and
the REPL draws through the WebAssembly terminal engine (§12); neither has a
fallback. A separate group in the same suite exercises `@executablemd/web`'s
`livePage` and `renderBody` directly under Bun, serving a caller-supplied page
and declared same-origin assets with exact security headers, custom submission
validation (`422` refusal and `204` acceptance), and clean teardown.

On macOS and Linux the executable needs no native addon. On Windows it carries
one: `@effectionx/process` stops a child through `ctrlc-windows`, an addon that
runs a helper program. That package finds both files by a path it computes, which
Bun does not embed, and an executable without the addon fails before its first
line. The build names both files literally. The executable writes the helper to a
temporary directory for each use and removes it afterwards. One suite row gives up
on a running command, which on Windows works only through both.

`ci.yml`'s `standalone-bun` job builds and runs it on the machine each of these
release targets runs on, with Bun 1.5.0:

| Target | Runner |
| --- | --- |
| `aarch64-apple-darwin` | `macos-15` |
| `x86_64-apple-darwin` | `macos-15-intel` |
| `x86_64-unknown-linux-gnu` | `ubuntu-24.04` |
| `aarch64-unknown-linux-gnu` | `ubuntu-24.04-arm` |
| `x86_64-pc-windows-msvc` | `windows-2025` |

`scripts/record-bun-host.ts` prints each row's target, system, processor and Bun,
and refuses a machine or a Bun that is not the one the row names, including an x64
Bun its system translates. The rows cover glibc Linux and no other. Every row
checks out line endings unchanged, because the executable embeds Markdown.

The Windows row leaves out what needs a POSIX terminal: the reopened REPL sessions
and the Sidekick suite below. It therefore says nothing about the REPL or its
terminal engine on Windows.

The same job runs `scripts/tests/advisory-lock.test.ts`: real processes contend
for the operating system's lock, Bun against Bun and Bun against Deno. It also
compiles a lock probe with Bun and runs that executable against itself. The probe
is separate from `xmd`, which takes the lock for agent sessions alone; Git
checkouts and `xmd upgrade` still have no Bun lock to select.

`scripts/tests/bun-session-ownership.test.ts` proves the executable's own
ownership on every row, with no terminal and no agent. A Deno process and a Bun
process each own one session in turn. While either does, both the Deno `xmd` and
the executable inspect the session and neither can recover it. Once the owner is
killed, the build of the other runtime recovers it. A session's construction route
is the first one published, whichever runtime reads it. On the Windows x64 row
the same suite adds a real embedded-adapter group for both `claude` and `codex`
through `xmd.exe run` with Node and npm on `PATH` and spaced home, adapter,
workspace and executable directories: it materializes the digest-verified
adapters, drives Bun-compiled native doubles for the host CLIs (one via `PATH`
and one via explicit override), verifies first-turn creation, persisted
two-member `agentArgv`, continuation of a legacy string-only record without
`agentArgv`, live Deno-owner contention refusal, and explicit current-revision
recovery after the owner dies.

`scripts/tests/bun-sidekick-sessions.test.ts` moves a real chat on every macOS and
Linux row. It moves a retained Claude and a retained Codex Sidekick
chat from Deno to the executable and back in real terminals. With a Claude turn
held open, each build asks for the session; the owner is then killed and its
session recovered. Both packaged adapters are real and install from npm; the
agent CLIs they launch are scripted.

The generated modules are the same bytes for every target, and
`standalone-bun-inputs` prepares them once on Linux x64. An Intel Mac cannot: the
pinned Rust toolchain for that host compiles the Markdown module to bytes the
recipe (§13) refuses.

#### The native dependency phase

Each row checks out the repository, sets up Bun 1.5.0 and the Deno peer, and
downloads those generated modules. It then runs
`bun --no-install scripts/setup-bun-deps.ts`, records its host, rebuilds the
Claude module in scratch to compare it (§11), checks the Markdown module (§13),
terminal runtime (§12) and Ghostty module (§14),
and runs its suites in that order. A failed check fails the row. The remaining
checks and suites still run after a successful host step unless cancelled.
The dependency command is the dependency phase of setup alone. It
installs into a separate fresh checkout, prepares no generated module and records
no prepared state, so `scripts/compile-bun.ts` still refuses the tree it leaves.

It runs before any package is installed, so it imports only local source and
built-ins, and `--no-install` keeps Bun from fetching what an import names. It
refuses, before the package manager starts:

- a Bun other than 1.5.0, or any argument but one `--offline`;
- a `node_modules` in the root or a member, a link or a partial one included. It
  never replaces or repairs an installed tree;
- a root `workspaces` other than `["packages/*"]`. Each directory there that has a
  `package.json` is a member, and a link there is refused;
- a manifest or a `bun.lock` that cannot be read or parsed;
- a `bun.lock` that does not record exactly those manifests.

The last check covers the root and every member, private ones included, in both
directions. Presence, `name`, `version`, and each key and value of `bin`,
`dependencies` and `devDependencies` are equal strings; key order does not matter
and a range that admits the same version is still a difference. Publication
membership (§2) is a separate rule. The refusal names the manifest, the field and
both values, with an absent one called absent:

```text
packages/agent/package.json dependencies.zod is absent, bun.lock workspaces["packages/agent"].dependencies.zod is "^4.3.6"
```

Running setup again cannot repair that. Either the manifest edit is restored, or
`bun.lock` is deliberately updated with Bun 1.5.0 in a separate checkout and
reviewed, restamped as §2 describes after a version bump. Setup does neither.

A shape outside these is refused rather than ignored:

| Part of `bun.lock` | Accepted |
| --- | --- |
| Envelope | `lockfileVersion` 1, `configVersion` 1, `workspaces` and `packages`, and nothing else |
| Root workspace | `dependencies` and `devDependencies` |
| Member workspace | those two, `bin`, and a nonempty `name` and `version`; each name belongs to one member |
| Member package | `["<name>@workspace:packages/<directory>"]` under the member's name. Every reference to a member is `workspace:*`, and every `workspace:` reference names a member |
| Registry package | `["<name>@<version>", "", metadata, "sha512-…"]` under a key that is or ends in the package's name. The metadata holds only `dependencies`, `optionalDependencies`, `peerDependencies`, `bin`, `optionalPeers`, `os` and `cpu`, and no member's name is taken from a registry |

A manifest declaring `peerDependencies`, `optionalDependencies`,
`peerDependenciesMeta`, `bundleDependencies`, `bundledDependencies`, `catalog`,
`catalogs`, `overrides`, `resolutions`, `patchedDependencies` or `directories` is
refused too. Versions, digests, peers and platforms are Bun's to resolve.

It then runs one `bun install --frozen-lockfile --ignore-scripts --linker
isolated` with the Bun that is running it, adding `--offline` when asked. No
install script runs. Development and this platform's optional packages are
installed. When the install has ended, however it ended, `bun.lock` must still
hold the bytes it held before; a changed or unreadable one fails setup even if
the install succeeded, and is reported after the install's own failure when both
happen. A failed install keeps its exit status. The checkout of a failed run is
discarded, and a retry starts from a fresh one with the same package cache if
that helps: `--offline` succeeds only when an earlier online run filled it.

### The documentation smoke

Metadata and documentation come from different places: a component's forms,
props and origin come from the registry in the module graph, and its long-form
prose comes from the packaged `components.md`. A binary that shipped the graph
and none of the assets therefore lists every component and prints every
component's metadata — which is why nothing short of asking for documentation
detects it.

`scripts/smoke-documentation.ts` asks, from a temporary directory that is not
the checkout and with a component search path of its own, so neither the working
directory nor `--include` can answer for the product's own documentation:

- `xmd syntax TempDir` renders the registry metadata *and* the long-form prose;
- `xmd syntax Prompt` does the same from the Agent package's own
  `components.md`, a second asset, with the `@executablemd/core` origin its
  components keep;
- `xmd syntax TemdDir` reaches the ordinary unknown-name refusal with empty
  stdout — the half that makes the probe evidence, because a binary missing its
  assets fails both lookups the same way, so a passing first case alone would
  not distinguish the two;
- `<Syntax names={["Elicit", "File"]} />` renders both packaged descriptions.

Its checks live in `scripts/lib/documentation-probe.ts` and are asked in three
places. `ci.yml`'s `smoke` job runs the script against the `dist/xmd` the README's
Build target produced, and every `standalone-bun` row asks the same of the Bun
executable it builds, so an include dropped from either build fails a pull
request. The release build runs it against every candidate, right after
that candidate is built and **before** it is uploaded (§15): each target builds
on its own native runner, so each binary can be asked whether its packaged
assets are there, and one that cannot document its own components never reaches
the assembled artifact a release promotes, attests or publishes.


## 11. Prepared Claude adapter

Claude's embedded snapshot is generated, not committed. Repository source carries exact public input pins, a readable adapter source patch, the SDK transformation, deterministic packaging code and expected output hashes. Complete Claude packages and pristine SDK source do not belong in tracked source.

`deno task deps` downloads and verifies those inputs, builds in invocation-private scratch using the pinned dependency lock/compiler, and publishes one complete gitignored module under `packages/acp/generated/`. Generation precedes caching any graph that imports it. `deno task setup` keeps the existing Deno-then-pnpm preparation order. Builds and checks consume this output without fetching, patching or installing producer inputs. Missing or stale preparation names `deno task setup` and refuses.

The payload contains the adapter runtime, one patched SDK runtime, truthful executable metadata and separate upstream notices. It omits pristine SDK source, build tools and the original SDK runtime dependency. Preparation verifies all input hashes and patch sites before publication. A changed input or missing/ambiguous patch site leaves prior complete output unchanged. Cancellation joins its tools and writes before removing invocation-owned scratch; publication uses staged atomic replacement. Readiness is recorded only after the complete preparation succeeds.

ACP explicitly includes the generated module in JSR publication. The npm builder copies it with the member and emits its imported graph. Canonical compilation embeds it through that same graph for every release target, without including producer trees or input archives. `deps:target` retains its existing target-cache-only role. Each source, package or release caller prepares before its first graph consumer; no published distribution needs the producer checkout or a runtime build.

Exact public source and SDK hashes, patch and compiler pins, deterministic file/container metadata, expected archive/module hashes and runtime correspondence are verified independently. Fresh preparation reproduces identical output. Distribution checks inspect JSR contents, execute the emitted npm package and exercise the host binary's prepared Claude path with a fake backend. `verify:clean` prepares a clone and proves the subsequent builds stay offline and leave dependency state and locks unchanged.

The shared Claude and terminal input archive path makes up to three total HTTP attempts when a response is 5xx, releasing each unsuccessful response before another attempt or refusal. Other HTTP failures and downloaded bytes that fail a pin stop preparation. Deno and native Bun preparation use this path; retrying an archive does not repeat the producer build or publish partial output. Ghostty's separate release fetch is outside this path.
If a request rejects before a response, the failure names the pinned asset without URL credentials or query parameters and retains the original error as its cause. It does not start another request.

### Preparing it with Bun

`bun --no-install scripts/prepare-claude-bun.ts` produces the same module with Bun
1.5.0, Git and the system's tar, and starts no other program. It is a low-level
native producer probe for separate Bun checkouts (`standalone-bun` rows or a
disposable reproduction) and is also invoked by `scripts/setup-bun.ts` (§10).
Alone, it installs no workspace dependency, records no readiness and is not a
setup command; `deno task setup` prepares contributor worktrees.

- Without an argument it writes the gitignored module, replacing an earlier one
  only when the new one is complete.
- With `--compare` it first requires the module already there to be the recipe's,
  rebuilds into scratch and requires equal bytes. It never writes to the module it
  was given or uses it in the rebuild.

Any other argument or Bun is refused before anything is read or downloaded.

Verification, patching, packing, expected hashes and publication are the ones
`deno task deps` uses. These steps differ:

1. The environment of every program is private to the run: home, configuration,
   package cache and temporary directories are new and empty. `PATH`, the variables
   Windows needs to start a program, and proxy and certificate settings are kept.
   Package-manager settings, `NODE_PATH`, preload options and Git's system
   configuration are not.
2. `bun install --offline --lockfile-only --ignore-scripts` derives `bun.lock` from
   the verified `package-lock.json`. Source that already carries a Bun lock or a
   `node_modules` is refused. The derived bytes must have the one SHA-256 the
   script records, on every host, and must name the compiler and SDK versions and
   integrities that `package-lock.json` and the recipe agree on. Nothing is
   installed before that.
3. `bun install --frozen-lockfile --ignore-scripts --omit optional` installs from
   that lock, and is the only command that downloads packages. The installed
   compiler's version and entry and the installed SDK declarations are then checked.
4. The same Bun runs that compiler, by its path inside the source.

Each of those three commands must leave every lock it started with as it was,
whether it succeeds or fails. Damage is reported after the command's own failure, and a
damaged input is never restored. A failed download is retried by running the
preparation again. On Windows the extraction leaves out upstream's one symbolic
link, which nothing compiles or packs.

Cancellation stops the running program and waits for it to close before scratch is
removed. A write or rename that has started is waited for too: before the rename
the previous module is untouched, and a rename that completes leaves the new one.

Each `standalone-bun` row runs `--compare` once, against the module Deno prepared on
Linux. That module stays the input of the row's suites and of every npm and JSR
release. A binary release prepares its own with Bun on each native runner
(§15).

### Maintained Codex adapter

Codex retains its maintained archive and generated snapshot route. Its adapter launches the selected host-installed Codex CLI and has no bundled Codex CLI dependency or executable fallback. Readable source changes, exact source, lock and compiler inputs, and a repeatable source build and pack procedure reproduce the shipped executable bytes. The archive, manifest and generated snapshot agree on content and digest. Source, JSR, npm and compiled distributions carry that same adapter. Producer preparation precedes builds and checks, which fetch and install no producer inputs. Fresh materialization contains no @openai/codex or Codex platform executable packages. Both adapters use the existing byte-digest identity; repacking does not migrate saved records or equate another snapshot identity.

Reproducibility covers the adapter bytes only. The host supplies the Codex CLI the adapter launches. Updating that CLI can change ordinary availability and the advertised model catalog without changing the adapter digest. Native-bound work remains governed separately by its exact executable build binding. [Decision 004](decisions/004-host-installed-codex-cli.md) records this trade-off.

## 12. Prepared terminal runtime (`@executablemd/cli`)

The CLI's terminal engine is `@bomb.sh/tty` 0.9.0 built from source with one local patch, not the published package. The published engine's text-measurement cache matches entries by hash alone, so two different texts with one hash share one width, and a REPL reading cut for that width refuses or loses characters (#1216). The patch compares the retained text bytes and measurement inputs after a hash match. Each engine instance copies a key into storage of its own only when it publishes the cache entry, so an entry refused for capacity keeps none. That storage is bounded by the wire buffer's nominal budget and reset before a layout that could exceed it. A key that still does not fit, including every key of a layout larger than that budget, which a resized instance can admit, compares against the call's own immutable wire bytes, and the cache resets after presenting. No copy is written outside that storage. The public runtime interface is unchanged.

Repository source carries the recipe (`packages/cli/vendor/tty/recipe.json`), the readable `clay-text-cache.patch` and the combined `NOTICE.txt`. The recipe pins the tty source and npm archives (tty commit and npm `gitHead` agree), the Clay source archive, the upstream debug-mode patch, the patch pre- and postimages, a WASI SDK 27.0 archive for each host, the compiler identity and argument vector, the upstream payload generator, and the expected WASM, generator output and runtime file hashes. Producer archives, compiler trees and generated WASM do not belong in tracked source.

`deno task deps` prepares it after the Claude adapter and before caching any graph: it downloads and verifies the inputs, applies the upstream and local patches, compiles with the pinned compiler and encodes the payload with the upstream generator, all in invocation-private scratch. It then publishes the gitignored `packages/cli/generated/tty/`: the ten published runtime modules with only `wasm.js`'s encoded payload replaced and a Deno self-types directive added, the ten published declarations byte for byte, and the notice. Any input, patch site, compiler identity or output byte that differs refuses, so a host whose compiler yields other bytes refuses rather than producing a different runtime. Publication stages the complete directory beside the old one and swaps it in; failure or cancellation joins its tools and writes and leaves the previous complete output. Readiness is recorded only after the complete preparation succeeds, and the preflight refuses missing, altered, unexpected or stale output, naming `deno task setup`.

CLI modules import the prepared module by relative path, so no distribution declares an external tty dependency. JSR selects `generated/tty/**` and excludes `vendor/tty/**`. The npm builder emits the modules through the CLI's graph, restores the supplied declarations and copies the notice. Canonical compilation embeds the modules through the graph and the notice as an include, without producer trees or archives.

Two fresh preparations reproduce the recipe's runtime. Distribution checks inspect the JSR selection and run its selected runtime, execute and typecheck the emitted npm runtime, and reopen a settled REPL entry through the host binary. `verify:clean` prepares a clone and proves the subsequent builds stay offline and leave dependency state and locks unchanged.

### Preparing the terminal runtime with Bun

`scripts/prepare-tty-bun.ts` produces the same 21 files with Bun 1.5.0 as the only
JavaScript runtime. It is a low-level native producer probe for separate Bun
checkouts (`standalone-bun` rows or a disposable reproduction) and is also
invoked by `scripts/setup-bun.ts` (§10). Alone, it installs no workspace
dependency, records no readiness and is not a setup command; `deno task setup`
prepares contributor worktrees, and one it prepared is refused.

| Command | Result |
| --- | --- |
| `bun --no-install scripts/prepare-tty-bun.ts` | Rebuilds the runtime, even beside an existing one, and publishes the directory once all of it matches the recipe. |
| `bun --no-install scripts/prepare-tty-bun.ts --verify` | Holds the runtime already there to the recipe and starts no program. |
| `bun --no-install scripts/prepare-tty-bun.ts --compare` | Verifies that runtime, rebuilds in scratch without reading it, and requires equal bytes. |

Any other argument or Bun is refused before anything is read. The two flags never
write to the runtime they are given. Verification reads bytes and evaluates nothing:
the directory must hold exactly the recipe's names, each a regular file with the
recipe's hash. Each mode reports its host, its Bun, the recipe and every hash; a
build also reports its compilers, the encoder and the engine.

A build needs Git, tar, `ps` and a `rustup` launcher on `PATH`. Archives, patches,
compiler arguments, assembly and publication are the ones `deno task deps` uses, with
the SDK archive the recipe names for the running Bun's own processor. These steps
differ:

1. The recipe file, the encoder crate's three files and `host.mjs` are held to
   digests the script records, before anything is downloaded and again where they
   are copied.
2. Every program gets a new, private home, configuration, cache and temporary
   directory. Of the caller's environment only `PATH` is kept, with proxy and
   certificate settings for the commands that download. Rust flags, wrappers,
   toolchain overrides, `NODE_PATH`, preloads and Git's system configuration do not
   reach them. A Cargo configuration in a directory above the crate is refused before
   Rustup or Cargo starts.
3. Rustup installs Rust 1.99.1 and `wasm32-unknown-unknown` into a private home.
   The release, host and commit of both `rustc` and `cargo` are checked before the
   locked crates are fetched, and that fetch is the last download.
4. The crate is built offline, in a second Cargo home that holds only the registry
   index and the four archives whose checksums the lock records. `Cargo.lock` must
   be unchanged after the fetch and after the build, however each ended. The encoder
   must import nothing and export what `host.mjs` calls.
5. Upstream's generator, its hash checked before and after, is copied with its first
   line pointed at `host.mjs`. The copy has a recorded digest too. The same Bun runs
   it in a directory holding only that copy, `host.mjs`, the engine and the encoder.

The encoder's own hash is reported and not checked: its source, compiler and output
are. [The producer's provenance](../packages/cli/vendor/tty/PROVENANCE.md) records
where the encoder comes from, why its `log2f` is exported and what to measure after a
change.

**Stopping.** A preparation has nine minutes. Reaching that limit, a failure or
cancellation stops the running program's whole process group, the compilers it
started included: with SIGTERM, and with SIGKILL after two seconds. If a signal finds
the group gone, the escalation ends, because the machine may reuse its number. Scratch is
removed when the program has closed and nothing in its group can still run. A member
that has exited but was never reaped cannot run, so it is not waited for. A program
that succeeds and leaves a process running has failed. When none of this can be shown
within those seven seconds, the command exits at once, publishes nothing, and names the
group and the scratch directory it left. Stop what is left, or discard the machine,
before removing the directory. The first failure is reported first when cleaning up
fails too. A failed build is not retried.

A write or rename that has started is waited for. The previous directory is put back
unless the complete new one has taken its place, so either is always whole. There is a
moment between the two renames when neither is there, and one preparation at a time
may publish to a checkout. If putting it back fails, the error names where it is kept.

These native rows check the runtime Deno prepared on Linux x64, which stays the input
of every suite and of every npm and JSR release; a binary release prepares its
own with Bun (§15):

| Target | Check |
| --- | --- |
| `aarch64-apple-darwin` | `--compare` |
| `x86_64-apple-darwin` | `--compare` |
| `x86_64-unknown-linux-gnu` | `--compare` |
| `aarch64-unknown-linux-gnu` | `--compare` |
| `x86_64-pc-windows-msvc` | `--verify` |

Bun refuses to build on Windows, where nothing owns the processes Cargo and clang
start. `deno task setup` builds there as before. The Windows row proves the bytes it was
given and no terminal behavior.

#### Carrying the runtime to another machine

A trusted macOS or Linux machine can supply the runtime for one agreed commit. Both
sides start from a fresh `git archive` export of that commit with line endings
unmodified, and neither needs a running workflow.

1. On the sender, copy the other generated directories into the export from a
   checkout that `deno task setup` prepared at the same commit, and leave
   `packages/cli/generated/tty` out. Run
   `bun --no-install scripts/setup-bun-deps.ts` once, then
   `bun --no-install scripts/prepare-tty-bun.ts`.
2. From the Git repository, bind `T` to that export, `REV` to the full commit and `D`
   to a new empty directory. Every file the commit tracks must be as it was.

   ```bash
   set -euo pipefail
   export LC_ALL=C
   M=packages/cli/generated/tty
   test "$(git rev-parse "$REV^{commit}")" = "$REV"
   check="$(mktemp -d)"
   trap 'rm -rf "$check"' EXIT
   git archive "$REV" | tar -xf - -C "$check"
   (cd "$check" && find . -type f -print0) | while IFS= read -r -d '' f; do
     cmp "$check/$f" "$T/$f"
   done
   git rev-parse "$REV^{commit}" "$REV^{tree}" > "$D/receipt"
   (cd "$T/$M" && shasum -a 256 -- *) >> "$D/receipt"
   cp -R "$T/$M" "$D/tty"
   ```

3. Carry `D` over a channel that is already trusted, with the sender's report beside
   it.
4. On the receiving machine, in Bash, bind `REV` to the independently agreed commit,
   `D` to the received directory and `T` to a new export of that commit. Copy the other
   generated directories in first when reproducing a whole row.

   ```bash
   set -euo pipefail
   export LC_ALL=C
   M=packages/cli/generated/tty
   test ! -e "$T/$M"
   check="$(mktemp -d)"
   trap 'rm -rf "$check"' EXIT
   git archive "$REV" | tar -xf - -C "$check"
   (cd "$check" && find . -type f -print0) | while IFS= read -r -d '' f; do
     cmp "$check/$f" "$T/$f"
   done
   { git rev-parse "$REV^{commit}" "$REV^{tree}"
     (cd "$D/tty" && shasum -a 256 -- *); } | cmp - "$D/receipt"
   mkdir -p "$T/packages/cli/generated"
   cp -R "$D/tty" "$T/$M"
   (cd "$T" && bun --no-install scripts/setup-bun-deps.ts &&
     bun --no-install scripts/prepare-tty-bun.ts --verify)
   ```

Only those files are carried: no `node_modules`, encoder, toolchain, cache or
readiness record. A failed candidate is discarded, and the runtime is never placed in
a prepared checkout. The hashes prove its content. That it belongs to `REV` rests on
these comparisons and on the channel.

## 13. Prepared Markdown boundary module

Core uses the Rust Markdown boundary crate from
`packages/core/vendor/markdown-boundary/` for Markdown boundary tracking and
formatter edit planning. Its recipe pins the Rust release,
compiler commit, `wasm32-unknown-unknown` target, and the hashes of the stripped
WASM and its generated module. Cargo's committed lock pins and verifies the crate
inputs. The Rustup launcher is a setup prerequisite.

`deno task deps`, also used by `deno task setup`, prepares the module before the
workspace install can follow Core's import. It installs the pinned Rust toolchain
and target when missing and fetches the locked crates. It builds offline in
invocation-private target storage and remaps source and registry paths so panic
locations do not depend on the checkout or Cargo cache. It atomically stages
the verified output at
`packages/core/generated/markdown-boundary.ts`. A change to a pinned input, either
Rust source included, or an altered output invalidates the prepared state. Normal builds and checks consume the module
without invoking Rustup or Cargo. The runtime-only filesystem contract job installs
its own test graph and needs no Core artifact.

Core includes the module in JSR and npm publication. The same module enters the
standalone binary through its import graph. The WASM target is independent of
the binary release triple, so `deps:target` only prepares the Deno dependency
graph of the requested release target. The release compile embeds the module
already prepared by `deps`.

### Preparing the Markdown module with Bun

`scripts/prepare-markdown-bun.ts` runs the same build with Bun 1.5.0, Rustup and the
native tools Rust needs, and starts no other program. It is a low-level native
producer probe for separate Bun checkouts (`standalone-bun` rows or a disposable
reproduction) and is also invoked by `scripts/setup-bun.ts` (§10). Alone, it
installs no workspace dependency, needs no Git, records no readiness and is not
a setup command; `deno task setup` prepares contributor worktrees.

| Command | Result |
| --- | --- |
| `bun --no-install scripts/prepare-markdown-bun.ts` | Rebuilds the module, even beside an existing one, and writes it once the WASM and the module match the recipe. |
| `bun --no-install scripts/prepare-markdown-bun.ts --verify` | Holds the module already there to the recipe and starts no program. |
| `bun --no-install scripts/prepare-markdown-bun.ts --compare` | Verifies that module, rebuilds in scratch without reading it, and requires equal bytes. |

Any other argument or Bun is refused before anything is read. The two flags never
write to the module they are given, repair it or accept another digest, and a failed
build is not retried.

Verification reads bytes and evaluates nothing. The file must have the recipe's
module hash, be exactly the generated declaration with standard base64 and one final
line feed, and decode to the recipe's WASM. Each mode reports its host, its Bun, and
the length and SHA-256 of the WASM and the module.

The environment is the caller's. `CARGO_HOME` and `RUSTUP_HOME` select where the
toolchain and crates are kept. Rust flags, wrappers or a Cargo configuration that
change the output are refused by its hash.

On macOS and Linux, Markdown preparation shares the bounded process-group owner
(`scripts/lib/bun-producer-process.ts`) used by terminal-runtime preparation,
with a five-minute time limit. On failure, timeout or cancellation it signals
the running tool's whole process group with SIGTERM, escalates to SIGKILL after
two seconds, and allows five more seconds to confirm through
`LC_ALL=C ps -A -o pgid= -o stat=` that only exited zombie members remain after
direct close. Stopping ends signalling once ESRCH shows the group is gone. A
program that exits 0 while leaving live writers fails. If settlement cannot be
proved within that bound, the command exits nonzero immediately without removing
live scratch or publishing output, naming the first failure, process group and
scratch path. On Windows a running tool is left to finish before anything is
removed, and `--verify` starts no program. A write or rename that has started is
waited for: before the rename the previous module is untouched, and a rename
that completes leaves the new one. When removing the target or stopping a tool
fails too, the first failure is reported first.

These native rows check the module Deno prepared on Linux x64, which stays the input
of every suite and of every npm and JSR release; a binary release prepares its
own with Bun (§15):

| Target | Check |
| --- | --- |
| `x86_64-unknown-linux-gnu` | `--compare` |
| `aarch64-apple-darwin` | `--compare` |
| `aarch64-unknown-linux-gnu` | `--verify` |
| `x86_64-apple-darwin` | `--verify` |
| `x86_64-pc-windows-msvc` | `--verify` |

A rebuilding row starts from empty Cargo and Rustup homes of its own and never falls
back to `--verify`. The other three hosts are not producers:
[DEC-036](decisions.md#dec-036-two-native-rows-rebuild-the-markdown-module-and-the-others-verify-it)
records why.

#### Carrying the module to another machine

A trusted Linux x64 or Apple silicon machine can supply the module for one agreed
commit. Both sides start from a fresh `git archive` export of that commit with line
endings unmodified, and neither needs a running workflow.

1. On the producer, copy the other generated directories into the export from a
   checkout that `deno task setup` prepared at the same commit. Run
   `bun --no-install scripts/setup-bun-deps.ts` once, then
   `bun --no-install scripts/prepare-markdown-bun.ts`. With the prepared checkout's
   Markdown module in place as well, `--compare` checks it instead.
2. From the Git repository, bind `T` to that export, `REV` to the full commit and `D`
   to a new empty directory. The crate must hold exactly the commit's files.

   ```bash
   set -euo pipefail
   V=packages/core/vendor/markdown-boundary
   M=packages/core/generated/markdown-boundary.ts
   test "$(git rev-parse "$REV^{commit}")" = "$REV"
   printf '%s\n' "$REV" > "$D/revision"
   git archive "$REV" "$V" scripts/lib/prepare-markdown-boundary.ts scripts/prepare-markdown-bun.ts > "$D/inputs.tar"
   mkdir "$D/source"
   tar -xf "$D/inputs.tar" -C "$D/source"
   diff -r "$D/source/$V" "$T/$V"
   for f in scripts/lib/prepare-markdown-boundary.ts scripts/prepare-markdown-bun.ts; do
     cmp "$D/source/$f" "$T/$f"
   done
   cp "$T/$M" "$D/module.ts"
   ```

3. Carry `D` over a channel that is already trusted.
4. On the receiving machine, in Bash, bind `V` and `M` as above, `REV` to the
   independently agreed commit, `D` to the received directory and `T` to a new export
   of that commit. Copy the other generated directories in first when reproducing a
   whole row.

   ```bash
   set -euo pipefail
   test "$(cat "$D/revision")" = "$REV"
   test "$(git get-tar-commit-id < "$D/inputs.tar")" = "$REV"
   diff -r "$D/source/$V" "$T/$V"
   for f in scripts/lib/prepare-markdown-boundary.ts scripts/prepare-markdown-bun.ts; do
     cmp "$D/source/$f" "$T/$f"
   done
   mkdir -p "$T/packages/core/generated"
   cp "$D/module.ts" "$T/$M"
   (cd "$T" && bun --no-install scripts/setup-bun-deps.ts &&
     bun --no-install scripts/prepare-markdown-bun.ts --verify)
   ```

A failed candidate is discarded, and the module is never placed in a prepared
checkout. The hash proves the module's content. That it belongs to `REV` rests on
these comparisons and on the channel.

## 14. Prepared Ghostty terminal module

Round Output uses the official Ghostty `libghostty-vt` 1.1.0 size-optimized
WebAssembly release. The recipe pins the upstream URL, module size, SHA-256,
and generated module digest. The upstream Minisign signature on the checksum
manifest is verified against Ghostty's published release key before a recipe
pin is accepted. Changing the version or artifact requires repeating
verification and recording its provenance beside the recipe.

`deno task deps`, as used by `deno task setup`, obtains the pinned module,
verifies its bytes, and stages the generated import atomically. A changed
recipe or altered generated module invalidates preparation. Published packages,
the standalone binary, and native Bun CI consume the prepared module with its
MIT notice. On `standalone-bun` rows, `scripts/verify-ghostty-bun.ts` verifies
the delivered generated module against the recipe without evaluating it;
separate Bun checkouts prepare it locally during `scripts/setup-bun.ts` (§10)
and re-verify it offline before loading third-party modules. Builds, checks and
Round Output need no download or Ghostty installation.

## 15. Bun executable release rehearsal

This pipeline qualifies a revision and builds every production release. Run the
**Bun release rehearsal** Actions workflow on the revision to qualify
and supply its workspace version; a tag runs the same jobs by calling the
workflow (§3). The first job checks both manifests of every
publishable member against that version. It then packs every publishable
member's npm tarball, verifies the set in a separate Bun consumer and uploads it
as `bun-npm-rehearsal` ([§10](#npm-tarballs-for-a-bun-rehearsal)) — a release
publishes those exact tarballs, so this job builds the npm half of a release as
well as proving it. It also prepares the Markdown and terminal transfer packets
on the native Linux x64 Bun producer.

That artifact is the one upload here whose retention depends on who called the
workflow. A tag build keeps it for 30 days, GitHub's whole rerun window, so a
failed npm job can be retried for as long as it can be retried at all (§7); a
dispatched rehearsal keeps it for seven, like everything else these jobs upload,
because a rehearsal publishes nothing. The condition reads `github.event_name`
and `github.ref_type`, which under `workflow_call` describe the *caller's* run:
a tag push through `release.yml` and a manual rehearsal are distinguishable
nowhere else in this file.

Each release target prepares in its own native runner and builds through
`scripts/build-bun.ts`. Receiving targets admit their packet through
`scripts/setup-bun.ts --from`. The job stages the artifact under the name used
by `xmd upgrade`, checks packaged documentation, and runs a document and the
version command with an empty executable search directory. Each runner records
a SHA-256 checksum of its binary.

On macOS and Linux, each candidate reopens a managed REPL entry created by
the published Deno-built v0.16.0 executable. The job checks the previous
binary against that release's checksum and uses a fresh checkout and retained
session root for the journey. The candidate answers with the recorded file
value and leaves the offline edit in place. This journey uses a POSIX terminal.

On the same targets, the upgrade rehearsal starts with a checksum-verified
copy of the published v0.15.0 executable. It provides the candidate and its
checksums through the compiled upgrade host's transport seam. The host uses
the Bun native installation lock, checks the candidate, and replaces the
scratch installation. The test compares the installed bytes with the
candidate and starts the installed executable to check its version.

Windows exercises the release-asset upgrade from `v0.15.0`. It verifies
the published checksum and version of the old executable, replaces the stopped
file with the candidate in a scratch installation, verifies the installed
bytes, and runs the installed version and document with an empty executable
search directory.

The final job checks the exact asset set against the shipped release-target
table and verifies every downloaded binary against its runner checksum. It
corrupts a scratch copy to check that verification refuses changed bytes. The
`bun-release-rehearsal` Actions artifact carries the five executables and
`checksums.txt`. The job logs record the revision, target, host and Bun version.

Every job here is read-only. The workflow declares `contents: read` under both
triggers, and the calling job in `release.yml` caps it there as well, so the
pipeline that builds an executable or a tarball holds no scope that could attest
or publish one. Attestation and publication are the tag workflow's (§3), which
reaches these artifacts by downloading them.
