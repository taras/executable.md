---
props:
  package:
    type: string
    pattern: "^packages/[a-z0-9][a-z0-9._-]*$"
    description: Workspace package to reserve on npm, e.g. packages/workflow
---

# executable.md

This is the development guide for the executable.md repository. It covers
preparing a checkout, building the `xmd` binary, and running the verification a
change owes before it is offered for review.

Three documents own the rest:

- [`AGENTS.md`](AGENTS.md) — the contribution, review and verification rules:
  which evidence a change needs, when a feedback commit is given, and what the
  delivery gate is.
- [`architecture.md`](architecture.md) — the invariants any implementation of
  the engine satisfies.
- [`specs/executable-mdx-spec.md`](specs/executable-mdx-spec.md) — what the
  product does, with the conformance matrix that pins it.

Follow a question into the [architecture reading map](architecture.md#reading-this-architecture):

- [Execution and diagnostic journals](architecture.md#a-document-running): what
  runs, what a Plan produces, and what a journal records.
- [Partial and completed replay](architecture.md#replay-and-effect-transactions):
  why a historical file read survives a later deletion.
- [Native Agent ownership](architecture.md#native-agent-sessions): handoff,
  release and executable compatibility.
- [Installed structural regions](architecture.md#the-installed-structural-syntax-boundary):
  demand, output and cancellation.
- [Plan recovery](architecture.md#typed-candidate-recovery-around-evaluate): why
  cleanup failure stops a candidate retry.
- [Current rules and historical decisions](specs/decisions.md#finding-the-current-rule):
  where the architecture, feature contracts and vision differ in authority.

Locate the package that owns the behavior you are about to change:

- `packages/core/` — the engine: the boundary scanner, component expansion,
  `exec` and `eval`, modifiers, and the `execute()` entry point.
- `packages/agent/` — the Agent components (`<AgentProvider>`, `<Agent>`,
  `<Session>`, `<Prompt>` and the permission regions), the `Agent` Api, Prompt
  journaling and held conversations. A Plugin imports `Agent` from
  `@executablemd/agent/api`; a host installs the components from
  `@executablemd/agent/host`.
- `packages/cli/` — the `xmd` command. `src/cli.ts` is runtime-neutral;
  `src/{deno,node,bun,bun-compiled,compiled}.ts` install the host adapters each runtime needs.
- `packages/runtime/` — the contextual host APIs — process, filesystem, env,
  config — that every other package reaches the host through.
- `packages/durable-streams/` — the journal protocol, replay and divergence.
- `packages/git/` — repository collaboration: `<Repository>`, `<Worktree>`,
  the `Git.*` operations, pull requests and issues, and the GitHub
  adapter behind them. It is the one Plugin `xmd` bundles, active by default for
  the run-profile commands — `run`, `plan` and `syntax`. The `xmd test` root is deliberately not one of them, so a
  test document may shadow these names; a nested `<Execution host="run">` child
  assembles the profile for itself.
- `packages/testing/` and `packages/test-agent/` — `<Test>` and the
  deterministic agent; `packages/test-support/` is the one BDD surface all three
  runtimes share.
- `packages/acp/` and `packages/web/` — the coding agent bridge and the web
  form host.
- `packages/workflow/` — a Plugin that keeps a document's run so it can stop and
  resume. `xmd` does not include it. Load it with
  `xmd --plugin=@executablemd/workflow`.
- `scripts/` — this repository's own tooling: setup, builds, release targets,
  and the checks CI runs.
- `specs/` — the specification each package is held to.

On a fresh clone, install the Rustup launcher alongside the JavaScript tooling,
then run setup. Setup selects and installs the pinned Rust toolchain and WASM
target.

```bash exec
deno task setup
```

Success provides the prepared checkout every command in this guide reads from,
including the source CLI the targets below run through.

With that in place, this guide is itself an executable document: each section is
a target you can select, and selecting one runs the commands it describes. Ask
the document what it offers:

```bash
deno task xmd run README.md --help
```

It answers with the properties this document declares and every target you can
invoke, each named by the reference that selects it and described by what
selecting it does.

A run takes its root document from a path, from standard input, or from one
`--eval` value. Writing `-` as the document reads standard input to end of file
and runs what it read, so a command that produces a complete document composes
with a run without a file in between:

```bash
deno task xmd plan "prepare the release" | deno task xmd run -
```

That composition is the whole relationship between the two commands:

```text
Plan produces a program.
Run executes a program from the host/CLI.
Composition decides whether and when a planned program runs.
```

`xmd plan` writes approved source and stops — to standard output, or to an
`--output` file it creates exclusively. Running it is a command you write.

Preparation is common to all of them, so the block above is the document's own
preamble: whichever target you select runs it first, and the checkout is
prepared again before the work you asked for.

Each command's output reaches you as it is produced, the way it does when you
type the command yourself. A command that exits nonzero ends the run there, with
that command's diagnostic on stderr and a nonzero exit status.

Every task these sections compose stays directly callable:

```bash
deno task setup     # install both dependency layouts, build the browser bundle
deno task build     # compile the standalone xmd binary
deno task lint      # oxlint + oxfmt
deno task check     # typecheck
deno task check:jsr # JSR publishability dry run
deno task test      # the full Deno suite
deno task verify    # prove a build and its readers share one checkout safely
```

## Setup

Prepare both dependency layouts and the browser bundle, yielding a checkout
ready for every build and verification command in this guide.

```bash
deno task xmd run README.md#Setup
```

Select it after changing a dependency, or whenever you want the checkout
restored on its own without building or testing. It executes `deno task setup`,
the preamble block above and the only command that installs a contributor
checkout's dependencies. Separate disposable Bun-only checkouts prepare and
build offline through the [separate Bun checkout
procedure](specs/release-process-spec.md#preparing-a-separate-bun-checkout-and-building-offline),
while CI's native Bun rows also verify [the native dependency
phase](specs/release-process-spec.md#the-native-dependency-phase),
[the Claude adapter](specs/release-process-spec.md#preparing-it-with-bun),
[the Markdown module](specs/release-process-spec.md#preparing-the-markdown-module-with-bun),
[the terminal runtime](specs/release-process-spec.md#preparing-the-terminal-runtime-with-bun),
and [the browser client](specs/release-process-spec.md#building-the-browser-client-with-bun).
Setup owns both dependency layouts — `node_modules/` and Deno's global cache —
and prepares them in the order their union resolves in: the pinned Markdown
boundary module, Deno's frozen install
and cached module graphs first, then pnpm's store beside it, then the browser
bundle.

The prepared layouts resolve for Deno, `tsc`, Bun, oxlint and the site. Builds
and checks read what setup prepared and leave tracked files, `node_modules` and
`deno.lock` as they found them, so they compose with one another.

## Build

Install the development launcher from the root of a prepared checkout.
Run the [installation example](examples/install-xmd-dev.md) with an existing `xmd`.

```sh
xmd run examples/install-xmd-dev.md
```

The example installs `xmd-dev` in `~/.local/xmd-dev/bin` and prints the PATH
step if your shell needs it. Add that export to your shell startup file if you
want it in later terminals. The dedicated directory lets you select this
launcher while keeping an older installation in place. To change the default
checkout, move the installed command aside and run the example from the new
checkout. If you previously installed a symlink at that destination, move it
aside before running the example. To select another prepared checkout for one
invocation, set `XMD_DEV_ROOT`. Run `xmd-dev` from your project directory.

Compile the standalone `xmd` binary: prepare the checkout and then build,
yielding `dist/xmd`, a self-contained executable for this host.

```bash
deno task xmd run README.md#Build
```

The build produces the browser bundle the binary embeds and compiles the CLI.

```bash exec
deno task build
```

Run `dist/xmd` directly once it reports success.

## Test

Run Focused and then Complete, yielding implementation-feedback evidence and
delivery verification from one invocation.

```bash
deno task xmd run README.md#Test
```

Testing comes in two levels, and this heading is the parent of both: Focused is
the evidence a change offers for review, and Complete proves that a build and
the runtimes reading beside it leave one checkout intact. The required CI checks
decide whether a change merges.

### Focused

Run the lint and format check, the typecheck, the JSR publishability dry run,
and the tests this branch and worktree affect, yielding the evidence a feedback
commit is offered with.

That is enough to show the change is sound, in the time a feedback loop can
afford. Each check is its own block, so the first command to fail is where the
run stops and what it stopped on is unambiguous.

```bash
deno task verify:focused
```

That task is this repository's entry point and enters this target directly.

```bash exec
deno task lint
```

```bash exec
deno task check
```

```bash exec
deno task check:jsr
```

```bash exec
deno task test --changed=origin/main
```

Success means all four reported clean: zero lint and format errors, no type
errors, `Success Dry run complete` from the dry run, and every affected test
passing. That is the state a feedback commit is offered from; `AGENTS.md`
describes what happens next.

`--changed` follows TypeScript imports, which cannot reach a Markdown suite's
documents. Name an affected suite's path instead, beside any TypeScript paths:

```bash
deno task test examples/adversarial-implementation/tests/Implementation.test.md
```

Call `xmd test` directly to choose the reporter for a Markdown test.

```bash
deno task xmd test examples/adversarial-implementation/tests/Implementation.test.md --reporter=failures
```

[Choose a test reporter](specs/testing-spec.md#choose-a-reporter).

### Complete

Run a build while Deno, Node and Bun read what it rebuilds, yielding proof that
they share a checkout and that the worktree is unchanged.

```bash
deno task xmd run README.md#Test/Complete
```

It runs `deno task verify`. One producer rebuilds the browser bundle while a
consumer under each runtime resolves packages, reads them and imports the bundle,
from before the build starts until after it ends. Participants are reported in a
fixed order however they finish, and the first failure's output is printed in
full. It runs no test suite, lint or typecheck; [CI
does](specs/decisions.md#dec-014-composability-proves-ownership-not-correctness-a-second-time).

```bash timeout=30m exec
deno task verify
```

`verify` compares tracked files, `node_modules` and `deno.lock` afterwards and
fails if any of them moved.

## Bootstrap

Validate and reserve a new workspace package name on npm, yielding the empty
package a later tagged release publishes to.

Adding a package to `packages/*` needs this one manual step before CI can
release it: a tagged release publishes with OIDC, and OIDC can only publish a
package that already exists, so the name is reserved by hand, once, per
package.

```bash
npm login
deno task xmd run README.md#Bootstrap --props-package packages/<name>
```

<If condition={props.package !== undefined}><BootstrapNpmPackage package={props.package} /></If>

<If condition={props.package === undefined}>

  No package was named, so nothing was reserved. Name one with `--props-package`
  to run the reservation; it explains each step as it takes it, previews the
  placeholder before publishing anything, and refuses rather than touch a package
  that already carries versions.
  [`specs/release-process-spec.md`](specs/release-process-spec.md) §6 carries the
  whole procedure, including the JSR half.

</If>
