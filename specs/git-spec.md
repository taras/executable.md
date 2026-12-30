# Git Specification

- **Status:** Built
- **Audience:** Git Plugin, host and provider implementors

This specification owns the vocabulary the bundled Git Plugin,
`@executablemd/git`, contributes: repositories and worktrees, local Git
operations and reads, pull requests, GitHub reads, and issues. It complements
[`architecture.md`](../architecture.md), which owns the implementation
invariants. The [Executable MDX specification](executable-mdx-spec.md) owns
authored syntax, bindings and ordinary component behavior, and the
[REPL specification](repl-spec.md) owns what an entry retains.

## 1. Where the components run

The components are one language with several providers beneath it. Each of
`<Git.Push />`, `<Issue>` and `<PullRequest>` has one implementation: it
interprets its props and forms, expands its own content, normalizes what the
document wrote and asks a semantic feature operation. What differs between hosts
is the policy beneath that operation — what it retains, what it reconciles and
what it replays — and nothing a document can see.

### 1.1 `xmd run`

Repository operations are part of that environment under Deno and Bun, in
source and compiled hosts. The ordinary provider operates over the caller's own
filesystem:

- The **ambient Repository** is the Git checkout the command was run in,
  discovered when the first element asks for one — never at installation — and
  remembered for the rest of the execution, including when there is none. Its identity is the canonical common
  Git directory and its selected checkout is the canonical checkout root, so a
  command started in a linked worktree names the same repository as one started
  in the primary checkout while Git operations act on the worktree. A document
  that never asks for a repository runs unchanged outside one. Each execution
  discovers its own: a nested `<Execution host="run">` builds a provider of its
  own and discovers from the working directory that `<Execution>` was written
  in, so a child under a `<Dir>` is in that directory's repository rather than
  in the one the outer command was started in.
- `<Repository name url base?>` selects a **managed checkout** beneath
  `~/.xmd/repositories`, and `<Worktree>` selects a linked one of whichever
  Repository is in scope. Both survive every execution and are held for one
  document execution by an exclusive non-blocking advisory lock.
- Local Git operations happen directly against the selected checkout. There is
  no transaction, no rollback and no replay, and none is claimed. A commit is
  made under the invoking user's own effective Git identity, captured from the
  trusted host by the first commit that needs it — a run that commits nothing
  asks the host nothing about who it is; a host where Git can name no
  identity refuses `<Git.Commit>` and names the two commands that fix it, and
  every other component stays usable. Nothing else is borrowed from the caller's
  environment: hooks, file-system monitors, signing programs and
  repository-supplied credential helpers stay disabled.
- `<Git.Push>` keeps the observe/adopt/fast-forward/refuse rules and stores
  private evidence of what it published. A paired `<PullRequest>` write is
  authorized by that evidence, so a new run must publish again before writing.
- `<Issue>`, pull-request reads, `<GitHub.Search>`, workflow-run reads and project
  snapshots reach the configured transports under the same host ceilings and
  retain nothing.

Node registers the same twenty-one declarations and installs no operational
repository provider, so `xmd syntax` describes one language everywhere and
every repository operation there reports an absent provider before a lock, a
credential, a subprocess or a request exists. `<Dir>` is canonical core's
rather than one of those declarations, and their host `API.Files` provider
supplies its directory operation, so directory composition remains operational
on every runtime.

`xmd run` journals no Git operation and replays nothing. `--journal` is a
diagnostic trace and is not continuation input.

### 1.2 `xmd repl`

A REPL entry performs ordinary file work against the caller's own filesystem,
like `xmd run`. What differs is that the host retains the reads, writes,
deletions and `<Dir>` ensures the entry performed in a checkout it is working in
— the ambient Git checkout it was started in, or a managed one it selected — so
an interrupted entry can be continued: a completed operation answers from its
record and touches nothing, and only an operation with no record executes.
Nothing is compared with the live filesystem and nothing is rolled back — a
recorded result and what is on disk may disagree, and the person reading the
screen is what resolves that.

`<Repository>` and `<Worktree>` are available to a REPL entry and are retained
on the same terms. The selector is the ordinary managed one §2 describes, with
its own creation, reuse, conflict and interrupted-adoption policy; what the
entry adds is a small routing record of what the selector answered, so a
completed selection is restored without calling a selector, cloning, adding a
worktree, reading a sidecar, opening a credential or taking a lock. A completed
selection says where the entry was working and nothing about what that checkout
now holds, so a continuation works after the checkout has been changed or
removed, while new work meets the current filesystem. Nothing is inventoried,
snapshotted or restored, and no managed checkout is deleted.

`<Git.Add>`, `<Git.Switch>` and `<Git.Commit>` are available to a REPL entry and
are retained on the same terms. The performers are the ordinary ones §3
describes — exactly the authored pathspecs, the ordinary branch rules, the
current index and nothing else — against the caller's own checkout, and the
entry adds a record of what each produced. A completed one is answered from that
record with no `git` invocation at all, and the object id a completed
`<Git.Commit>` bound describes the commit that was made then rather than the
checkout's current HEAD; nothing re-resolves it. A live `<Git.Commit>` reads the
invoking person's own author and committer from the trusted host, once per entry
and only when a commit really runs, captures the clock after deciding the index
is nonempty, and commits exactly that index.

No transaction encloses a local operation, so an Add that native Git refused
partway leaves what it had already matched staged, and the refusal says what
`git` reported rather than claiming the staging was discarded. There is no
exactly-once local effect either: native completion and acknowledgement are
separate moments, so an interrupted entry whose commit object exists and whose
result was never recorded runs that `<Git.Commit>` live again and may report
`empty-index` instead. Nothing adopts, predicts, repairs or rolls back a local
operation.

`<Git.Files>`, `<Git.Changes>`, `<Git.Diff>`, `<Git.File>` and the read form of
`<Git.Commit>` are available to a REPL entry and are retained on the same terms,
with one difference that follows from what they are: a read changes nothing, so
it takes the selected placement's ownership of a managed checkout where it has
one and nothing else. An entry committing in a checkout and an entry reading it
do not wait for each other. Within one entry they do: every operation of that
entry that runs `git` against one shared Git directory — the five reads, the
three transitions and the publication's own observation — takes the same turn,
and a read keeps it until its children have joined and its page is acknowledged.
A completed read is answered from its record with no `git` invocation, and the
page it answered with describes the repository as it was then — a saved `next`
used in a *new* read is the one place a changed answer is noticed, and it
refuses there rather than combining two observations.

`<Git.Push />` is available to a REPL entry, and what it retains is the [REPL
specification](repl-spec.md)'s subject. The reconciliation is the one §§3.4 and
7 describe — observe, adopt, publish a proven absence or a proven ancestor once,
refuse divergence and permanent ambiguity, report unavailability — reached under
the entry's own owner and invocation identity. What an entry adds beneath it is
the *request* it published before contacting anything: the branch, the commit,
the destination ref and the admitted origin it asked for, so an interrupted
publication reconciles that exact request rather than resolving a new one. The
objects a publication reads come from the caller's own checkout through a
read-only door.

A paired `<PullRequest>` write in a REPL entry saves its request before
contacting the Git host and retains the reconciled outcome. The entry's last
acknowledged publication of that branch, from that checkout, at that commit
admits the upsert. A self-closing `<PullRequest />` details read and the three
collection reads need neither a Repository nor a working directory. Each
retains the provider's complete result. Restoration passes through live
composition and validates the GitHub PR URL. No repository allowlist
governs REPL reads or their restoration. `<Issue>` is available on the
same terms as publication.

## 2. Repository and Worktree

`<Repository>`, `<Worktree>` and `<Dir>` are one component language. What an
author writes — the forms, the props, what `as` binds, and the refusal
vocabulary — is the same under every host.

A checkout is a directory. `<Repository>` and `<Worktree>` select a managed
checkout beneath `~/.xmd/repositories`, described by a closed version 1 sidecar
and held for one document execution by an exclusive non-blocking advisory lock;
reuse compares creation identity alone and never resets, cleans, fetches,
repairs or deletes; and a Worktree written outside a lexical `<Repository>`
belongs to the ambient Repository the command was run in.

The ordinary managed selector publishes its sidecar by writing an exclusive
temporary sibling and atomically renaming it only after the checkout is complete
and verified. A metadata-free slot is adopted only after proving the exact owner
and locator, the branch and base this request resolves to, the creation commit
still being HEAD, the object format, linked-worktree registration where
applicable, and that the slot contains nothing but the checkout. Otherwise
selection refuses and leaves every byte unchanged.

A REPL entry selects through that same selector and records the answer rather
than the checkout (§1.2). The hold lasts for the entry rather than for one
document execution, so a later `<Dir>` inside the same entry is still protected,
and a completed selection takes no hold at all — the first genuinely new file
operation inside a restored placement reacquires it, and so does the first
genuinely new Git operation.

A Repository selection carries a provider-minted identifier, a display name, the
credential-free repository identity and the selected checkout path, and grants
nothing. Every operation authenticates the selection it was handed against the
installed provider's private state before it touches Git, so a replaced
contextual Repository can misname a checkout and be refused but can never reach
one.

`<Repository>` and `<Worktree>` are ordinary registered defaults, so a
repository-local component with either of those names is chosen ahead of them.
`<Dir>` is not one of those registrations. It is a name canonical core owns
([Executable MDX](executable-mdx-spec.md) §§5.3, 6.13.2), so it is present in
every execution, no repository-local component is chosen ahead of it, and a
document reaches it with a Files provider alone.

**These components describe known refusals; document-authored regions decide
whether to print and continue.** A refusal one of them recognizes — a locator
that cannot be used, a base that names no commit, a branch another checkout
holds, a name reused for a different configuration, a Worktree with no enclosing
Repository, an invalid `<Dir>` — is reported with a fixed, sanitized diagnostic
and then fails the operation it is part of, so later siblings do not execute. An
authored `<PrintErrors>` region prints that refusal once and continues under the
region's ordinary policy. None of these components declares that recovery on an
author's behalf: doing so would decide it for every failure the invocation owns,
including invalid props, a provider that is not installed, and an answer that
does not parse, none of which is something a document asked for.

A failure of the content a caller projected belongs to the region that text is
written in, exactly as it would through any other component.

### 2.1 Repository

`<Repository>` owns an authorized Git locator, shared object storage, remote
metadata and one primary non-bare checkout.

```md
<Repository
  name="api"
  url={props.apiRepository}
  base={props.apiBase}
>
  <File path="openapi.json" as="schema" />
</Repository>
```

Initial props:

| Prop | Required | Meaning |
| --- | --- | --- |
| `name` | yes | the name this Repository is selected by |
| `url` | yes | authorized HTTPS, SSH or other Git-supported locator |
| `base` | no | initial branch or ref; remote default branch when absent |
| `as` | no | ordinary binding of the checkout path |

There are initially no public `path`, `provider`, `remote` or credential props.
The provider owns the layout; the host owns authorization and credentials. A
locator that needs one is reached through the authentication the invoking host
already has, on the terms §9 states — there is no XMD credential store,
credential prop, token argument or credential-copy command.

When first reached, Repository authorizes the locator, resolves `base` or the
remote default branch, pins the resulting commit and creates or reconciles the
named primary checkout on that branch. Reuse does not query a moving
branch again.

The checkout is ordinary named-branch Git state, not detached HEAD. Lexical
Repository installs it as contextual cwd while expanding children. A
self-closing Repository with `as` creates or reuses it and binds its path.

When `base` resolves only to a tag or a bare commit rather than a branch, the
checkout is created on a deterministic provider-owned branch and that branch is
what the record names. HEAD is never left detached, because a detached checkout
gives a later Switch, Commit or Push no branch to mean anything against.

A locator is admitted before it is used, and admission is an allowlist: an
`https`, `http`, `ssh`, `git` or `file` URL carrying no userinfo, Git's
`user@host:path` form, or an absolute local path. A locator carrying a
credential is refused rather than rewritten, because rewriting it would select
a repository nobody asked for. What the sidecar holds is the admitted locator
itself; what travels through a journal, a binding or a diagnostic is its
fingerprint.

Reusing a Repository name is compatible only when the admitted locator and the
requested base both agree; an incompatible reuse is refused and repoints
nothing. Refusals are reported with a fixed vocabulary — the locator could not
be used, the base names no commit, the remote has no default branch, the name is
already taken by a different configuration — and never carry a Git message
or a host path.

The immutable Repository creation record contains its name, locator fingerprint,
requested base or its absence, creation commit, initial primary branch and
object format.

### 2.2 Worktree

`<Worktree>` creates an additional linked checkout inside an enclosing lexical
Repository:

```md
<Repository name="api" url={props.apiRepository}>
  <Worktree
    name={props.candidateName}
    branch="feature/new-api"
    base="main"
  >
    <File path="openapi.json" as="candidateSchema" />
  </Worktree>
</Repository>
```

Initial props:

| Prop | Required | Meaning |
| --- | --- | --- |
| `name` | yes | Repository-local name; expressions are allowed |
| `branch` | yes | named branch checked out by this Worktree |
| `base` | no | starting ref only when the branch must be created |
| `as` | no | ordinary binding of the checkout path |

With no `base`, a missing branch starts from the primary checkout's current
commit. An existing compatible branch is checked out rather than recreated.
Reusing a Worktree identity with incompatible configuration fails. A branch
already checked out by another checkout fails instead of moving it or silently
using detached HEAD.

Worktree has no repository locator, path, force or detached-head controls.
Its lexical and self-closing path behavior matches Repository. A branch the
remote published counts as existing, so naming one checks it out rather than
recreating it at another commit.

The immutable Worktree creation record contains its Repository's name, its own
name, requested branch, requested base or its absence, creation commit and
checkout path. These records describe creation alone. Current HEAD, refs, index
and linked-worktree administration live solely in the checkout.

The pairing that both binds a path and renders descendants is a self-closing
Worktree captured with `as`, followed by a lexical `<Dir>` inside the enclosing
Repository:

```md
<Repository name="project" url={props.repository} base={props.base}>
  <Worktree name="implementation" branch={props.branch} as="worktree" />
  <Dir path={worktree}>
    <!-- stages and final report -->
  </Dir>
</Repository>
```

A lexical Worktree written with `as` keeps ordinary generic capture semantics:
its rendered descendants are captured and suppressed, and it does not bind the
checkout path while also rendering them.

### 2.3 Directory context

`<Dir>` creates or adopts a directory and gives its content that lexical cwd.
[Executable MDX](executable-mdx-spec.md) §6.13.2 owns its contract. `<Dir>`
changes only cwd: it neither selects nor replaces the Repository in scope, so a
Git operation inside a directory beneath a selected checkout still addresses
that same Repository. An authored absolute host path needs opt-in plus effective
write permission; provider-owned Repository and Worktree placement is a separate
operation and grants none.

Under the interactive `xmd repl` the ensure is retained where the target is in a
checkout the entry is working in — the one it was started in, or a managed
placement it selected, the managed checkout root itself included — so continuing
an interrupted entry answers a completed ensure from its record and asks the
provider for nothing (`specs/repl-spec.md`). The root counting is what makes the
self-closing Worktree and sibling `<Dir>` pairing above retained there: the
`<Dir>` stands at exactly the checkout the selection named. Outside a lexical
Repository a REPL entry has no such Repository to replace: each Git element acts
on the checkout its own directory is in (`specs/repl-spec.md`, The repository a
directory is in). A generated fragment gains no `<Dir>` there either — the
REPL's write table is the ordinary one, which does not hold it.

## 3. Git operations

Which checkout an operation acts on is decided the same way everywhere: by the
Repository in scope and by the contextual working directory, neither of which
admits anything. Operations happen directly against the selected checkout: no
transaction encloses them, nothing rolls back, nothing replays under an ordinary
run, and no such claim is made.

An ordinary commit records the invoking user's own effective identity, and a
host that can name none refuses rather than substituting one. A Commit reads the
written Git object back to verify that its author and committer identities match
that captured identity. Message-byte verification alone does not establish it.

A REPL entry performs Add, Switch and Commit through those same performers and
keeps a historical record of what each produced (§1.2).

Several ordinary Git settings name a *program* — a hook directory, a signing
helper, a file-system monitor — and a checkout's `.git/config` is something a
document can write. A `post-commit` hook in particular runs after a commit has
succeeded, so every check made about the object would pass with the hook's work
already done, and it is not one `--no-verify` skips. So those settings are fixed
by the provider for every command it runs, where they outrank the repository's
own configuration, and a commit is unsigned.

### 3.1 Switch

```md
<Git.Switch branch="feature/new-schema" base="main" />
```

`branch` is required. Creation-only `base` is optional and defaults to current
HEAD. Existing branches switch without reset; missing branches are created. A
branch the repository's remote published counts as existing, so naming one
checks it out rather than creating another. `base` is therefore consulted only
when the branch must be created. Compatible local changes may carry, changes Git
would overwrite fail and a branch checked out elsewhere fails. There are
initially no path, detached, force or discard controls. `<Git.Checkout>` remains
absent until its broader commit/path-restoration behavior has a distinct
contract.

Which checkout moves is decided by where the element is written: the enclosing
`<Repository>` supplies the Repository and the contextual working directory
supplies the place, so the same element inside a `<Dir>` at a Worktree moves
that Worktree. A directory *inside* a checkout selects that checkout — a Git
operation written in `<Dir path="packages/core">` still operates on the whole
checkout that directory belongs to, and that directory is only where the
operation runs.

No Repository to act on, a Repository selection the provider did not mint and a
directory inside no checkout of the selected Repository fail before Git runs.

Switch renders nothing, binds nothing and takes no content.

### 3.2 Add

```md
<Git.Add paths="release/notes.md" />
<Git.Add paths={["packages/core", "packages/cli", "deno.lock"]} />
<Git.Add paths="." />
```

`paths` is a required non-empty Git pathspec string or array. Matching new
files, modifications and deletions are staged. Omission never means all paths;
`"."` is explicit. Add returns no value and initially has no `all`, `update`,
`patch`, `force` or `intentToAdd` props.

One string is the one-entry array, and an array is passed to Git as written:
order, repetitions, spelling and Git's own pathspec magic all survive, because
each of them changes what is staged. The whole array is one command. An empty
string, an empty array and an empty entry are refused rather than read as "here"
or as "everything".

A pathspec must be well-formed text. A string is UTF-16 code units and need not
be well-formed, but the way to Git is UTF-8, and an unpaired surrogate becomes
U+FFFD in transit — so what Git received would differ from what the document
wrote. A pathspec holding one is refused as malformed input, before Git runs,
wherever the request enters: a document's element and a direct call on the
composition Api are held to the same boundary. Nothing is normalized or
respelled to make one fit, and every well-formed string — U+FFFD included, along
with newlines, separators, repetitions and pathspec magic — reaches Git exactly
as written.

`paths` is a pathspec, not a way of choosing a checkout. Which checkout is
staged is decided the way §3.1 decides it, and every pathspec is read relative
to the working directory the element was written in — so `<Git.Add paths="." />`
inside a `<Dir path="packages">` stages that directory rather than the checkout
that contains it.

Add renders nothing, binds nothing and takes no content.

A pathspec that matched no files, one that selects an ignored path — Add has no
force control — one that leaves the checkout, and one whose Git pathspec magic
is invalid are each something the document asked for and did not get. No refusal
names a path, quotes Git, or reports a file Git discovered.

Native Git is not all-or-none here. A command naming an ignored path stages
everything else it matched before refusing, and what it staged stays staged.

### 3.3 Commit

```md
<Git.Commit message={commitMessage} as="commit">
  <Git.Add paths="release/notes.md" />

Generated from validated release metadata.
</Git.Commit>
```

Commit expands its content completely first, so a nested operation has finished
before a commit exists to include it. Which checkout it commits in is decided
the way §3.1 decides it.

Unlike Switch and Add it produces a value, so it renders nothing and is written
with `as`: the binding is the full object id of the commit.

A `ref` prop selects the read form in §6 instead. Creation without `ref` is
unchanged.

**The message.** With only `message`, that string is the whole message. With
only content, the rendered child text is. With both, `message` comes first, one
blank line separates them, and the non-empty rendered child text follows.
Content that renders no text — a staging child — contributes nothing, so a
`message` prop written beside one is the whole message. A message with no text
in it is refused.

The child text is never trimmed on its own. The composed message is
canonicalized once, and once only: CRLF and bare CR become LF, whitespace is
removed from the end of the complete message, and exactly one final newline is
added. Everything before that end survives unchanged — including the blank lines
a rendered body begins with, which are part of what that content is. Those bytes
are what Git commits, verbatim — Git's own message cleanup is disabled — and
what it wrote is read back and compared.

A message must be well-formed text, on the same terms and for the same reason as
a pathspec in §3.2, and a message that is not already canonical is refused where
it reaches the composition Api directly rather than quietly rewritten.

**Time.** The provider captures one instant while the operation runs, truncates
it to whole seconds and records it as both author and committer time. There is
no prop and no caller-supplied time.

**What it commits.** Exactly the index. There is no `paths`, no implicit
staging, no `allowEmpty`, no `amend`, no signing and no author or force control,
so unstaged and untracked work stays where it is.

Commit renders nothing. A commit has exactly one parent, which is the commit the
checkout was on, and the tree the index described, and the checkout ends on it
on the branch it began on. A merge, an amend-like transition, a message that
came back different or a time that is not the captured one fails.

An index that already holds what HEAD holds is nothing to commit. That is
decided from the checkout's own state, so no command runs and no object is
written, and it is refused as `empty-index`.

### 3.4 Push

```md
<Repository name="project" url={props.repository}>
  <Git.Switch branch="release/1.4" />
  <Git.Add paths="release/notes.md" />
  <Git.Commit message="Prepare 1.4" as="commit" />
  <Git.Push />
</Repository>
```

`<Git.Push />` takes no props. There is nothing to name: the remote is the
Repository's own `origin`, the branch is the one the selected checkout is on,
and the commit is the one that branch points at. Which checkout that is, is
decided the way §3.1 decides it, so the same element inside a `<Dir>` at a
linked worktree publishes that worktree's branch instead. There are initially no
`remote`, `branch`, `refspec`, `path`, `force`, `upstream`, `provider` or
credential props: publishing somewhere other than where the checkout is takes an
explicit contract this component does not have.

It renders nothing, binds nothing and takes no content.

**Where the remote sits.** The branch this publishes to belongs to a Git host,
so Push reconciles through §7. It observes the destination before it mutates,
and what it observed decides what it does:

| The destination | What Push does |
|---|---|
| is proven absent | performs the exact non-force push, once |
| already holds this exact commit | adopts it, and performs nothing |
| holds a commit proven to be anywhere in this commit's ancestry | performs the same exact non-force push, once |
| holds a commit this one does not contain | conflicts |
| holds a commit the authenticated object source cannot read | conflicts, because compatibility was not proved |
| could not be observed | is temporary unavailability, and authorizes nothing |
| could not be decided | is ambiguity, and is refused |

**Advancing a branch is publishing it.** A document publishes one branch
repeatedly — a supervised iteration commits, pushes, commits again and pushes
again — and the destination it finds the second time is the commit it published
the first time. Advancing over it is what "push this branch" means, so there is
no prop, no second component and no author-visible reconciliation vocabulary for
it. The commit needs only to be *somewhere* in the ancestry of the one being
published; the intervening commits do not have to have been published.

That ancestry is proved locally, inside the authenticated object-source
attachment of §7, from the objects that source already holds — the same ones
the push would publish — and the proof has exactly two answers. It never
fetches: an object retrieved in order to answer the question would be evidence
the question created, so an observed commit the source cannot read is an
ordinary conflict. A proof that reaches neither answer is a boundary failure
like any other, and is not a finding about the remote.

What authorizes the push is therefore wider; what the push *is* has not changed.
The concurrency guard is still the exact `<commit>:<destination>` refspec, which
native Git applies only where it fast-forwards, so a destination that moved
between the observation and the push is refused by Git rather than overwritten.
Push never force-pushes, resets, merges, rebases or fetches, never changes the
checkout, and it never creates or changes `branch.<name>.remote` or
`branch.<name>.merge` — on success, on refusal, on cancellation and on crash
alike.

**When a push says nothing conclusive.** A nonzero push earns exactly one more
exact observation and nothing else. The destination equalling the commit is what
settles it; anything else is a boundary failure, and no completion is invented.
What Git printed is never read as evidence either way.

Push is explicit. Neither Commit nor PullRequest publishes implicitly.

**The one refusal of its own.** A checkout whose HEAD names no branch has
nothing to publish. It is decided from the checkout's own state, before a
Git-host effect exists and before any remote is contacted, and it is a
`unnamed-branch` refusal a document can act on. Failure otherwise follows §3.1.

**What reaches the Git host, and how.** The network operation never runs through
the selected checkout's own `.git/config`. A document can write that file, and
`remote.origin.pushurl`, a `url.<base>.pushInsteadOf` rewrite, a `pre-push`
hook, a credential helper and a signing program are all things it could then
name. The provider instead runs the transport in a disposable repository of its
own, configured by nothing but its own creation, which reads the selected
checkout's object database through a read-only alternate — the authenticated
private object-source attachment of §7. The transport destination is the exact
admitted locator, not a mutable `remote.origin.url` or `pushurl`, and the push
carries one explicit refspec, no upstream option and no force option.

Pointing that alternate at the object database says where Git starts reading,
not where it stops. An object database names further ones in
`objects/info/alternates` and Git follows that chain transitively, and a
symbolic link anywhere under `objects/` redirects a read before Git reports
anything about it — both are things a document can write. Everything Git may
traverse is therefore proven to resolve inside the object database the provider
authenticated, before the first remote observation and after every local
admission check.

That chain is read the way Git reads it, spelling included. An entry beginning
with `"` is a C-style quoted path Git unquotes before resolving anything, so the
same bytes name an external database to Git and a relative path with quote
characters in its name to anything comparing spellings — and a directory of that
literal name, planted inside the authenticated database, would answer for a
traversal that never goes there. Quoting Git itself rejects is ordinary text to
Git and to this proof alike. An entry whose exact path cannot be named is
refused rather than approximated. A graph that leaves it is rejected rather than
repaired: deleting an authored alternate would publish from a database the
provider edited on the author's behalf, and ignoring one would publish from a
database that is not the one it verified. The refusal is a boundary failure —
nothing is observed, nothing is performed, nothing is published, and the
document fails — and it repeats no path an author wrote. A linked worktree
shares the Repository's object database, so one proof covers both kinds of
checkout.

**What a publication authorizes.** An ordinary run retains no reconciliation
record. It leaves private evidence in the provider instance that verified the
publication: the checkout, the branch and the commit. The last publication of a
branch is the one that counts, because a branch is published more than once and
where that sequence ended is what the branch holds now. A new run holds no
evidence and must publish again before writing a pull request.

### 3.5 Multiple repositories are explicit composition

There is no transaction spanning repositories:

```text
API Commit completes
        │
        ▼
SDK Commit starts
        │
        ✕ interruption
```

Each Commit, Push and PullRequest succeeds or fails on its own.
Document structure expresses ordering, retry and failure policy. It never makes
two Git repositories one atomic domain.

## 4. Pull requests

The authored form chooses the operation. A self-closing PullRequest reads;
a paired PullRequest creates or updates, including a pair whose content renders
nothing. That choice comes from the engine's recorded form, not from rendered
text or the number of children.

### 4.1 Read an existing pull request

```md
<PullRequest url={url} as="pr" />
<PullRequest url={url} yq=".body" as="description" />
<PullRequest url={url}
  yq='pick(["title", "body", "state", "headSha", "baseSha"])'
  as="details" />
```

The read requires url and accepts provider, yq and maxBytes. It needs no
Repository, working directory or Git.Push. URL canonicalization, provider
selection, the operator's allowed ceiling, authentication, normalized-result
validation and durable replay use the read boundary of §4.3. It changes no
remote state and performs no create or update.

The complete documented record is:

```ts
{
  providerId: string,
  number: number,
  url: string,
  state: "open" | "closed",
  title: string,
  body: string,
  draft: boolean,
  headBranch: string,
  headSha: string,
  headRepository: string,
  baseBranch: string,
  baseSha: string,
  baseRepository: string,
}
```

providerId is the provider's stable opaque identity. number is a positive safe
integer. The URL identifies the requested PR; its number and base repository
must agree with the request. The GitHub repository strings are full_name
values. SHAs use the existing Git object-id contract. Other identity, title,
branch and repository strings are nonempty. The record is closed: provider
transport fields do not become public fields. A GitHub null body becomes the
empty string; other body text is preserved exactly. Open and closed records,
including fork heads, are readable. GitHub's merged PRs have state closed.
Reviews, comments and checks remain separate reads.

Omitted yq means ".". Evaluate it over the complete record before paging the
selection. Exactly one JSON value is an answer; no value, several values or an
invalid expression refuses as invalid-query. The read produces the standard
selected-value page of §6: {value, next, prev, last}. A selected string pages
by 4096 code points, a selected array by 20 items, and other values remain
whole. Thus "." includes the full body inside its record, while ".body" pages
the body text itself.

There is no default byte budget. maxBytes, when supplied, is a positive safe
integer counting the compact UTF-8 serialized page including navigation.
It travels with navigation and a later explicit maxBytes replaces it. A
selected value or item that cannot fit refuses as invalid-query.

Each navigation member is a yq string for the neighbouring page or null.
A continuation names the canonical PR URL and the content fingerprint of the
complete normalized record it observed. Following it against another URL or a
changed record refuses as stale-continuation, including a body edit that leaves
headSha unchanged. A fresh query without that continuation reads the current
record.

With as, bind the structured page and render nothing. Without as, render the
page as JSON, using Query's formatting in the language specification §6.22.
For example, pr.value.body is the full description in the default read above;
description.value is one page of the selected description text.

A self-closing invocation refuses title, number, base and draft. A paired
invocation refuses url, provider, yq and maxBytes. Missing required props and
mixed forms refuse before provider work or paired content expansion. An empty
or whitespace-only yq and an invalid maxBytes refuse before provider work.

### 4.2 Create or update a pull request

```md
<Repository name="project" url={props.repository}>
  <Git.Push />
  <PullRequest
    number={props.pullRequestNumber}
    title="Prepare release 1.4"
    base="main"
    draft={true}
    as="pullRequest"
  >
Prepared from commit {commit}.
  </PullRequest>
</Repository>
```

title and as are required for the paired write. `number` defaults to none,
`base` defaults to the Repository's recorded initial branch, `draft` defaults to
false and the rendered content is the body, verbatim — nothing trims or reflows
what a document wrote, and content that renders nothing is an empty body. Which
checkout the pull request belongs to is decided the way §3.1 decides it, so the
head is the branch that checkout is on and there are no `repository`, `head`,
`remote`, `provider`, `token`, `label`, `reviewer`, `merge` or implicit-push
controls.

Content expands first and completely. A body that never finished rendering stops
everything this component owns, before a Repository is observed, a checkout is
selected or a Git host is contacted.

**The paired form is an upsert over one explicit pull-request identity.**
Without a number the document asks for a pull request from this head to this
base: one is created, or the compatible one an interrupted earlier attempt
already created is adopted rather than duplicated. With a number it asks for
that exact pull request: its title, body, draft state and base are brought to
what the invocation says, and when they already say it nothing is changed. The
head is never rewritten — a numbered pull request whose head is not already this
checkout's head branch and commit is a conflict, as is one that belongs to
another repository, was opened from a fork, or is no longer open. Nothing is
reopened, merged, closed or commented on.

**Neither form pushes.** Direct remote observation is not a substitute for
authorization to create or update one: the host must already hold its own
successful `Git.Push` for the same Repository identity, head branch, full
destination ref and head SHA. Under an ordinary run that is the evidence §3.4
leaves in the provider. Under a REPL entry it is the entry's last acknowledged
publication ([REPL specification](repl-spec.md)). What authorizes is where the
sequence of publications ended: a host that has published past the head a pull
request would name holds no evidence for that head. Missing evidence and
conflicting evidence are two fixed local refusals, because saying "push it
first" would be advice to do something the document already did. Each happens
before the Git host is observed, and so do a missing or replaced Repository
context, a working directory inside no checkout, and a checkout whose HEAD names
no branch.

**The `as` result is stable evidence of what the write settled on**, not a live
pull-request snapshot. It is exactly the filtered Repository identity — name,
locator fingerprint, requested base, creation commit, primary branch and object
format — the provider's own stable pull-request identity, the number, the URL,
the state `open`, and the head and base SHAs of the snapshot the reconciliation
finished at. Reviews, comments, checks, labels, reviewers, merge state and later
title, body, draft or branch movement are separate reads or effects rather than
freshness smuggled into the result.

**Reconciliation.** The natural key is one of two shapes, because the two modes
name different external resources:

```text
{ mode: "create", repository, headBranch, baseBranch }
{ mode: "update", repository, number }
```

The complete request fingerprint covers every input, so a changed title, body,
draft flag, base, head commit or number diverges at the durable position rather
than consuming the result retained for another question. In create mode, a
branch pair with no open pull request and no closed or merged one is absent and
is created once; one whose single open pull request agrees with every field the
request names is adopted; one that disagrees, or holds a closed or merged pull
request, is a conflict; more than one open pull request is ambiguous, even if
one of them fits. In update mode, the numbered pull request is fetched exactly:
one that already holds every requested field is adopted as a no-op, and one that
differs in a mutable field is the requested completion being absent, with the
existing pull request retained as the pre-state that a performed update
describes itself against.

**The first adapter** works over `github.com`, on direct same-repository pull
requests. It is selected from the private admitted locator — the admitted
credential-free HTTPS, SSH-URL and `git@github.com:owner/repository` forms, with
an optional terminal `.git` — and a Repository this adapter does not recognize
is refused as an unsupported effect kind from observation, before any remote
work. The credential is read from `GH_TOKEN`, then `GITHUB_TOKEN`, then `gh auth
token --hostname github.com`, only after local admission succeeds; a variable
that is set but empty names no credential and stops the search rather than
continuing it, and no credential is inherited by a child process. The same three
sources, in the same order, are what every shipped GitHub adapter uses — §9.
Creation is one REST creation; an update is one REST field change and, when the
draft state differs, one GraphQL draft transition, each issued at most once per
attempt and followed by exactly one observation that decides the outcome. A
rejected mutation, a partial multi-call update, a transport failure and an
unreadable answer are all temporary unavailability rather than a settled
failure: nothing is repeated inside the attempt, and a later explicit attempt
observes what is now there and finishes only what is left. A page walk that
cannot be completed — a next relation this adapter will not follow or cannot
read — is unavailability too, and never an empty candidate set. The locator, the
endpoint, the credential and every raw response stay inside the per-invocation
provider closure: public routing middleware receives the frozen JSON request of
§7 and nothing else, and the journal holds the normalized record alone.

### 4.3 Pull-request evidence

Three self-closing components read what a pull request already holds:

```md
<PullRequest.Reviews  url={pullRequest.url} as="reviews"  />
<PullRequest.Comments url={pullRequest.url} as="comments" />
<PullRequest.Checks   url={pullRequest.url} as="checks"   />
```

Each takes one required `url`, an optional `provider`, requires `as`, renders
nothing and binds one JSON array. `<PullRequest.Checks watch>` waits instead
(§4.4). The URL is the identity: a pull request is a public object with a
canonical address, so a document that can name one can ask what it holds — there
is no `<Repository>` to be inside of, no working directory to be at, and no
repository or number prop, because the URL says both and the selected provider
parses them out of it. Each is self-closing only, declared to the engine rather
than asked about, so a paired invocation is refused before the component's body
runs.

Three components rather than one, for the reason Push and PullRequest are two:
three separate remote collections, three durable effects, three independent
replays and failures. One component returning three lists would make a partial
answer indistinguishable from a complete one.

**One surface, two operations.** Reads and upserts are both asked of
`PullRequestApi`, reached under the contextual name
`executablemd.git.pull-request` — the shape `<Issue>` already has:

```ts
read(url: string, options: PullRequestReadOptions): Operation<PullRequestReadResult>
upsert(pullRequest: PullRequestInput, options: PullRequestUpsertOptions): Operation<PullRequestResult>
```

The self-closing PullRequest read of §4.1 uses this same read operation with
kind "details". Its normalized result is {kind: "details", details:
PullRequestDetails}; the details are the closed record documented in §4.1. The
existing reviews, comments and checks envelopes keep their current shapes. The
provider and retained boundary validate the complete envelope before projection.
Selection and paging happen over the restored details record after this read
boundary; yq and maxBytes are presentation inputs rather than new provider
operations.

There is no registry, no resolver, no routing protocol and no private terminal.
A provider is ordinary middleware around these operations: an adapter composes
`PullRequestAPI.around(...)`, looks at what it was handed, and either handles
the request or delegates it untouched. The rule applies to each method
independently.

**Selection.** Without an explicit discriminator a provider matches its own
URLs; the shipped GitHub adapter recognizes public `github.com` pull requests
and passes everything else along. With `provider` named, only the provider of
that exact name may handle it, which is what makes a self-hosted deployment
wearing the same `/{owner}/{repository}/pull/{number}` shape addressable.

**Once middleware matches, it owns the answer.** Its validation and its refusal
are final: it does not delegate after matching, and no provider catches the
surface's base error to implement a fallback. A refusal from the selected
provider ends the request rather than starting a search for another one, because
a search is how a document that named one service quietly reaches a different
one.

Canonicalization is provider-neutral and happens before any of this, so the
component, the durable request and every adapter read one answer. A credential
in the URL, a query and a fragment each make it something other than the plain
name of a pull request, and none is stripped.

`upsert` answers with the complete identity §4.2 settled — repository,
providerId, number, url, state, headSha and baseSha. Issue's upsert answers with
a URL alone because that is the whole of its portable contract; a pull request
already has a stronger shipped one, and adopting Issue's topology does not erase
it.

**A read is not a reconciled effect.** The paired upsert of §4.2 reconciles
because it mutates a remote and must adopt an interrupted attempt rather than
repeat it. A details or evidence read changes nothing, has no natural key and no
pre-state, and is an ordinary non-mutating durable read. An interruption before
the result commits may repeat its requests; no incomplete result is retained.
Completed replay restores the full normalized record or collection without
opening an authentication session or sending anything. Details selection and
paging use that retained record.

**Complete, or unavailable.** The host follows the provider's pagination until
the collection is complete. A transport failure, a rate limit, an authentication
failure, an ambiguous 404, malformed content, an item the adapter cannot read, a
next relation off the authorized origin, and a walk still going at the page
limit are all *unavailable*: the read fails and binds nothing. None becomes a
short list. An empty array means the authenticated provider completed the
collection and found none — which is why the two are distinguishable at all.

**The answer is held to the request.** A payload naming another repository,
another pull request or another head is a protocol failure rather than data.
Checks observe the pull request's head first and read every result at that exact
SHA, and each record carries it, so evidence always says which revision it
describes. Every check item is held to the head its own envelope names: an item
describing another commit is refused rather than reported as this head's, which
is a rule about the record and not only about what one adapter collected.

**Every value is read whole, wherever it arrives.** A read is answered at three
places, and each is validated completely. The provider's answer is read before
anything serializes it — serializing first projects an envelope out of the
received object, so a member the contract does not name would be dropped on the
way rather than refused. A retained snapshot is read again before it is reused.
And the answer the whole composition finished with is read once more before the
element binds an array, because semantic and transport middleware unwind after
the provider's snapshot is acknowledged and what they hand back may be a
transformation of it or an answer of their own. An invalid value binds no array
at any of the three: a received one retains the failure rather than a sanitized
success, a restored one appends no replacement, and a final one leaves the
acknowledged snapshot exactly as it was recorded.

**An admitted read is acknowledged only after its own attempt has closed.** The
read runs in a child attempt whose outcome is held across that attempt's
teardown, so the authentication session the transport opened has actually closed
before the success or the ordinary refusal reaches the journal. Teardown that
fails raises instead and publishes neither: that failure is nobody's authored
outcome, so it ends the execution and no later durable work follows it.
Cancellation publishes nothing, and a refused append is the existing persistence
failure carrying the adapter's error as its cause.

**Authentication and reach are the host's.** The credential is the host's own,
acquired for the request and disposed with the invocation. Which pull requests
may be read by an ordinary run is operator configuration — the `allowed` list in
`XMD_WORKFLOW_GITHUB_PULL_REQUESTS`, checked before a session is opened, a
credential is read or anything is sent — and a document names a URL, never a
host or a credential. Absence of that configuration authorizes no URL read and
disables nothing else: the paired `<PullRequest>` upserts on the host's own
matching Push evidence, which no configuration grants or withdraws. The [REPL
GitHub adapter](repl-spec.md) selects its API base from the Git Plugin's REPL
settings and admits reads without this allowlist. Nothing of the credential, the
endpoint, the raw response or the pagination state is retained: what the journal
holds is the complete normalized request and the normalized evidence, across the
ordinary secret gate. The retained request is the whole normalized question: the
operation, the canonical URL, the provider discriminator, the read kind, the
owner that asked and the site it asked from. The effect's name covers the
question rather than the owner.

The retained result is a discriminated envelope: `{ kind: "reviews", items }`,
`{ kind: "comments", items }`, or `{ kind: "checks", headSha, items }`. Only a
checks result has a head, so the other two carry no member a reader must know to
ignore. Only `items` becomes the component's binding.

The records are closed and provider-neutral. Bodies and provider messages are
retained byte-for-byte, because a reviewer reading a summary of an objection has
not read the objection; identifiers are decimal strings, because a provider
identifier already exceeds what a JSON number holds exactly; and timestamps are
the provider's own strings, unreformatted. Check runs and commit statuses keep
their separate vocabularies under a `kind` discriminator — a commit status's
`error` is not a check run's `failure`, and collapsing them would report that a
check ran and failed when the provider said it never ran.

Each component declares the exact array it binds, which is what makes `as`
mandatory: an invocation that forgot it is refused before a credential is read
or a request is sent. The records are closed on exact membership rather than on
presence, so a payload carrying one member more than the contract names is
refused rather than passed through to a binding. An identifier that cannot be
held exactly is refused too: a rounded one names a different object.

Two failures are told apart. *Unavailable* is a host that did not answer —
transport, rate limit, credential, an unfinished page walk. *Protocol-invalid*
is a host that answered about the wrong subject, or with an item outside the
contract. Every field an answer is authenticated by is required, not optional: a
review or comment that does not say which pull request it belongs to, a check or
status that does not say which commit it describes, and a pull request that does
not name its own number and repository are all refused. A well-formed answer to
another question is still the wrong answer.

### 4.4 Watching checks

`<PullRequest.Checks>` also waits for a pull request's checks to settle:

```md
<PullRequest.Checks url={pullRequest.url} watch as="checkResult" />
```

Without `watch` the element is the snapshot read above and binds the same
array, `[]` included. With `watch` it renders nothing and binds one result.
By default the watch has no time deadline. An explicit positive safe integer
`timeoutSeconds` bounds the watch:

```ts
type CheckWatchResult = {
  outcome: "success" | "failure" | "incomplete";
  reason?: "timeout" | "head-changed" | "read-error";
  headSha: string | null;
  checks: CheckRecord[];
};
```

`success` and `failure` are settled results and carry no `reason`; `incomplete`
always carries one. `headSha` is the head the watch pinned, or `null` when no
successful details read named one before the watch ended. `checks` is the last
complete collection accepted for that head, in provider order, each record
exactly the snapshot's record. A timeout without `watch`, an invalid explicit
timeout, and a missing `as` refuse before a provider, credential or request is
involved. The bound result is read whole before it binds, the way a snapshot is.

**Completion.** The watch observes every check run and commit status reported
for the pinned head, and waits until every one of them has settled — including
after one has already failed. Successful, skipped and neutral results pass. A
check run's failure, cancellation, timeout or action-required conclusion and a
commit status's failure or error fail. Every other state is still running, and
so is a completed check run with no conclusion. A collection that reports no
checks keeps the watch waiting: nothing reported is not everything passed. Once
every reported check has settled, any failed one makes the outcome `failure`;
otherwise it is `success`.

**Pinning.** The first successful `details` read of the pull request pins its
head, before any collection is read. That head is the one the watch reports on
through every collection failure, retry and continuation that follows. Each
cycle then reads the head again with `details` — except the first, which follows
the pinning read — reads the ordinary `checks` collection, which observes the
head itself and reads every result at that SHA, and reads `details` once more
before accepting it. A different head on any of the three ends the watch as
`head-changed`, with the pinned SHA and the collection accepted before it, even
when the collection just read would have settled the watch; a head that moved
before a collection is reported without paging the new head's checks. A watch
never follows a moved head; starting another watch is the caller's decision.

**Timing and failures.** With an explicit timeout, one absolute deadline
starts before the first read and bounds every request, page, retry delay and
poll sleep. An expired deadline starts no read. Each timer arm lasts at most
2,147,483,647 milliseconds. Intermediate timer wakes keep the same deadline
and leave polling in flight. Both forms poll immediately and wait ten seconds
after an accepted unsettled collection or five seconds before retrying a read.
A failed read leaves the last accepted collection intact.

A bounded watch retries admitted read failures until the deadline. At expiry
it binds `incomplete` with `read-error` after an unresolved read failure, or
`timeout` otherwise. A watch without a deadline retries transient failures
until a read succeeds, the watch is cancelled, or it encounters a terminal
failure. GitHub transport failures, HTTP 403 (which can signal rate limiting),
408, 429 and 5xx are retryable. A missing credential, other unsuccessful HTTP
responses, invalid evidence, and a page walk outside the pagination rules are
terminal. An admitted terminal failure ends a watch without a deadline with
`incomplete` and `read-error`, the pinned head if available, and the last
accepted collection. Admission refusals, including an unmatched URL or a
target outside the host's ceiling, fail the element before polling.

**Progress.** Each accepted collection whose summary differs from the last one
shown writes one live line through `DocumentOutput`: `Checks at <short head>:
<passed> passed, <failed> failed, <pending> pending`. A read that could not
complete and will be retried writes `Checks at <short head>: retrying after a
read error`, or `Checks: retrying after a read error` before a head is pinned. A
line identical to the last one shown is not written again. Progress is live
output only; it is not part of the element's rendered output or its binding.

**Which hosts watch.** The watch is asked of the `PullRequestChecksWatch` Api
under `executablemd.git.composition.pull-request-checks-watch`, separate from
`PullRequestOperations` so a profile that does not support it refuses before any
read; its default refuses with `unsupported`. Only the [REPL entry
host](repl-spec.md#watching-a-pull-requests-checks) installs it. An ordinary run
refuses `watch`. Time is read through `PullRequestWatchClock` under
`executablemd.git.composition.pull-request-watch-clock`, wall-clock by default,
so a host or suite can supply its own.

**Retention.** A watch retains three effects, each named `{site}:{fingerprint}`
over the question `["watch", url, provider-or-null,
decimal-timeoutSeconds-or-null]`. The input records the operation, URL,
provider, timeout in seconds or JSON null, owner and site. Bounded watches keep
their original input and fingerprint.

| Type | Retained value |
| --- | --- |
| `pull_request_checks_watch_deadline` | `{ deadline }` with JSON null for a watch without a deadline. A bounded deadline is epoch milliseconds, encoded as a JSON integer through `Number.MAX_SAFE_INTEGER` and as a canonical decimal string above it. |
| `pull_request_checks_watch_head` | `{ headSha, failing }` when the head is pinned or pinning ends without a head |
| `pull_request_checks_watch_result` | the result above |

Polling happens only inside the head and result effects. Each runs in a child
attempt and publishes its outcome after the attempt's sessions close.
Intermediate collections are never retained. A continued watch restores its
deadline or absence of one and any pinned head, then runs the first unfinished
effect. Time away counts against an explicit deadline. A completed watch
restores its result without a read, a sleep or a progress line. Cancellation
aborts outstanding work and publishes neither the effect in progress nor a
result binding.

### 4.5 Saving failed GitHub Actions job logs

```mdx
<PullRequest.Checks url={pullRequest.url} logs="evidence" as="result" />
<PullRequest.Checks url={pullRequest.url} watch logs="evidence" as="watched" />
```

With the optional `logs` directory, a snapshot binds `{checks, logs}` and a
REPL watch adds `logs` to its usual result. An incomplete watch binds an empty
`logs` array. Omit `logs` to get the usual snapshot or watch behavior and
bindings.

A snapshot selects completed check runs with conclusion `failure` from its
pinned head. A settled watch uses the same selection from its final checks.
Other conclusions, pending checks, commit statuses, and checks from other
apps are skipped. Selection preserves check order and considers each check
ID once. Downloads use the GitHub adapter for `https://github.com` pull
requests, with the same read configuration as the snapshot or watch.

For each candidate, the adapter verifies the pull request number, base
repository, and pinned head. It verifies the check's identity, app, and
failure, the completed Actions job's association, head and failure, and the
run attempt's identity, repository, and head. A check from another app yields
no log result. A job-log request must return a single HTTPS redirect. The
storage request carries no GitHub credential or GitHub API headers.

The directory is relative to the project root. It uses forward-slash segments
and excludes empty segments, `.`, `..`, drive prefixes, and control characters.
Each file is named `run-<runId>-attempt-<runAttempt>-job-<jobId>.log`. Files
permissions and destination resolution apply. The adapter accepts a nonempty
valid UTF-8 response of at most 16 MiB. It enforces the limit while reading even
without `Content-Length`, and preserves the bytes, including any byte order mark
and original line endings.

A successful log receipt is `{checkId, status: "saved", path, jobId, runId,
runAttempt, headSha, sha256}`. An ordinary download or publication failure
yields `{checkId, status: "error", message}`. Check records and the watch
outcome keep their CI conclusions. IDs are decimal strings, the attempt is a
positive integer, and `sha256` is the lowercase SHA-256 of the saved bytes.

Each selected check has its own effect, named by the authored occurrence,
subject, and destination directory. The effect owns verification, download, and
publication. The REPL uses the permission-checked host writer and records the
compact receipt without routing the payload through the entry file recorder. The
effect journal carries identity and outcome only. Completed outcomes restore
during partial replay without checking the live head or contacting GitHub.

No file is written until the full transfer is verified. A failed or
interrupted transfer leaves any previous file intact. A successful publication
can replace an earlier file at the same path with a complete version. If a
host stops after the atomic rename and before acknowledgement, a continuation
can retry the unacknowledged effect. A host commit error can leave either
complete version and yields an error receipt.

## 5. GitHub reads

`<GitHub.Search>`, `<Project.Items>`, `<Project.Fields>`, `<GitHub.Actions.Runs>`
and `<GitHub.Actions.Runs.Get>` read GitHub directly. They change nothing.

### 5.1 GitHub repository search

`<GitHub.Search query="is:pr is:open" as="page" />` is a self-closing value
component from the bundled Git Plugin. The host authenticates the Repository
selection and derives the search scope from its GitHub origin. An enclosing
`Repository` selects the target. An ordinary run or REPL entry can also use its
ambient selection; in a REPL entry that is the checkout the element's directory
is in. A missing selection, an origin that does not name a GitHub repository, or
a host without a search provider raises an ordinary document error before
credentials or transport are opened.

Ordinary runs read `XMD_WORKFLOW_GITHUB_PULL_REQUESTS` on invocation. Its
`allowed` list must match the selected repository before the adapter opens
credentials or transport. Missing or nonmatching authorization refuses the
search. An admitted search uses the configuration's `endpoint` when supplied and
otherwise uses `https://api.github.com`.

A REPL entry uses the [REPL GitHub read
policy](repl-spec.md#the-issue-an-entry-filed-and-the-one-it-read) for
admission, API base and authentication. In every mode a missing credential or a
transport failure after admission is reported distinctly from an authorization
refusal. The entry retains the admitted request and answer per occurrence.
Replaying an acknowledged search restores the validated answer without
contacting GitHub. An ordinary error that reaches the entry root is recorded and
the REPL permits a successor after cleanup.

The query uses GitHub REST issue search syntax and includes exactly one
standalone positive `is:issue` or `is:pr` qualifier. Additional result-kind
qualifiers, including aliases, are refused. Repository, organization, user and
owner qualifiers are refused before authentication or transport. Parentheses
belong in quoted terms, and Boolean operators apply to search terms.
The adapter sends the exact authored query with the selected repository's
`repo:` qualifier. Optional `sort` and `order` use GitHub REST values. Order
requires sort and defaults to `desc` when sorting. Omitting both uses best
match. The adapter preserves GitHub's item order.

With `paginate` omitted or false, one invocation fetches one page and `as`
binds the original GitHub response object. `page` defaults to 1 and `perPage`
defaults to 20. Page size is an integer from 1 through 100. A page whose first
result would be beyond GitHub's 1,000 accessible results is refused before
transport. An in-range page can contain up to `perPage` items, including the
final page when its first result is inside the window.

With `paginate={true}`, `page` is the starting page and `perPage` is the
size requested on every page. The adapter follows GitHub's REST `next`
relation sequentially until it is absent or the accessible window ends.
Each link must identify the immediately following page at the same API
endpoint with the same scoped query, page size and ordering. An invalid
link within the window fails the read. Redirects fail a paginated request.
The binding is an ordered JSON array of original response objects, including
a one-element array when the starting page is the only page fetched.

Both forms preserve item order and all provider JSON fields, including
`total_count`, `incomplete_results`, nullable fields and unfamiliar members.
Transport headers and credentials stay with the adapter. GitHub applies its
search rate limits to every request. A rate-limited page fails the entire read
without a retry or a wait for the budget to reset. Authentication and transport
failures, malformed responses, and items from a different repository or of a
different kind fail the entire read. A valid incomplete page binds its original
incompleteness indicator. Cancellation stops the walk and publishes no result.
`Query` projects from `.items` for one page and from `.[].items` when pagination
is enabled.

An ordinary run reads afresh. A REPL entry retains the admitted repository, full
request and full result as one `github_search` read. Pagination mode is part
of the request identity. Replay validates every retained page against the
admitted request and restores the result without opening a GitHub session.
A failed later page publishes no successful partial result.

### 5.2 GitHub project items

`<Project.Items>` is a self-closing component from the bundled Git Plugin. Deno
and compiled hosts provide snapshots in ordinary runs and REPL entries. Use
`watch` only in a REPL entry. The component requires `as` and an HTTPS GitHub
project URL of the form `https://github.com/orgs/OWNER/projects/NUMBER` or
`https://github.com/users/OWNER/projects/NUMBER`.

Ordinary runs and REPL entries accept eligible organization and user project
URLs without a project allowlist. Ordinary runs use `https://api.github.com`.
REPL entries can override that base with `XMD_REPL_GITHUB_BASE_URL` or
`--github-base-url`.

The host validates the URL and API base before credential access. The provider
uses `GH_TOKEN`, then `GITHUB_TOKEN`, then the GitHub CLI's stored login
when neither variable is set. Use a Projects read credential supported by
the endpoint. Organization reads support tokens with the organization's
Projects read permission. User project reads require a classic token or
OAuth credential with `read:project` access.

The provider sends GET to the corresponding
`/orgs/OWNER/projectsV2/NUMBER/items` or `/users/OWNER/projectsV2/NUMBER/items`
REST endpoint. It passes the optional `query` as GitHub's native `q` filter.
Omitting it reads all accessible item kinds. The project's visibility under the
credential governs which items are available, including items from other
repositories. To retrieve project field values such as Status, supply
`fields={[123, 456]}` with the project's numeric field IDs. The provider passes
the IDs as GitHub's `fields` parameter. GitHub returns the title field by
default. The provider issues only listing requests.

A snapshot binds an array of original item objects in GitHub's order,
including an empty array when a complete read finds no matches. The reader
uses the next cursor from GitHub's Link header, which can name the owner
by numeric ID. Every page request keeps the original endpoint, project, query
and fields. Redirects, unusable continuations, repeated cursors and failed
pages fail the entire snapshot without binding a partial array.

With `watch`, the entry reads immediately and polls every ten seconds after
each complete empty observation. The first complete nonempty observation
binds `{ outcome: "matched", items }`. A failed observation or an expired
deadline binds `{ outcome: "incomplete", reason, items: [] }` with `reason`
set to `read-error` or `timeout`. An optional positive number `timeoutSeconds`
is valid with `watch` and bounds polling and in-flight reads. Without it,
the watch has no deadline.

Cancellation stops reads and polling without binding a result. REPL entries
retain acknowledged snapshots and watch outcomes. Replaying a retained result
restores its binding without a GitHub request. An unfinished observation can be
attempted again when execution continues.

### 5.3 GitHub project fields

`<Project.Fields url="https://github.com/orgs/acme/projects/7" as="definitions"
/>` is a self-closing component from the bundled Git Plugin and requires both
`url` and `as`. It uses the same hosts, project URL admission, API base and
credentials as [Project.Items](#52-github-project-items).

The provider sends GET to `/orgs/OWNER/projectsV2/NUMBER/fields` or
`/users/OWNER/projectsV2/NUMBER/fields`. It binds one array of original field
definitions across all pages in GitHub's order. Each definition includes a
positive safe-integer `id`, string `name` and string `data_type`, with
type-specific properties such as single-select `options` preserved. A complete
empty listing binds `[]`. The numeric IDs can be passed to `Project.Items`
for the same project.

The snapshot follows the same cursor and failure rules as `Project.Items`.
Malformed definitions and failed pages fail the read without binding a partial
array. REPL entries retain acknowledged field snapshots. Replay
applies the host’s project URL admission rules and validates the retained array
before restoring it without a GitHub request.

### 5.4 GitHub Actions workflow runs

`<GitHub.Actions.Runs>` lists pages of the selected repository's workflow
runs. `<GitHub.Actions.Runs.Get>` reads one run by its ID:

```xmd
<GitHub.Actions.Runs workflow="ci.yml" branch="main" as="page" />
<GitHub.Actions.Runs.Get id={page.runs[0].id} as="run" />
```

Both are self-closing components from the bundled Git Plugin with optional
`as`. With `as`, each binds its structured result and renders nothing. Without
`as`, each renders that same result as JSON, using Query's formatting in the
language specification §6.22. They have separate prop contracts, and each
refuses a prop the other declares.

The listing accepts these props, all optional:

| Prop | Value |
| --- | --- |
| `workflow` | A workflow's positive integer ID, or its filename ending in `.yml` or `.yaml`. A path and a numeric string are refused. |
| `branch` | A nonempty head branch name |
| `event` | A nonempty event name, such as `push` |
| `headSha` | A full lowercase commit ID of 40 or 64 hexadecimal digits |
| `page` | A positive integer, 1 by default |
| `perPage` | An integer from 1 through 100, 20 by default |
| `paginate` | A boolean that defaults to false |

Without `workflow` the provider sends GET to
`/repos/OWNER/REPOSITORY/actions/runs`. With it, the provider sends GET to
`/repos/OWNER/REPOSITORY/actions/workflows/WORKFLOW/runs`. An invocation with
`paginate` omitted or false sends one request and returns its page.

With `paginate` enabled, the provider starts at `page` and follows GitHub's
`next` links in order. Each link must advance exactly one page and preserve
the authorized API endpoint, repository, workflow, filters and page size.
GitHub can name the same repository by numeric ID in a link. The provider
accepts that spelling only when validated run data identifies the repository
by that ID. An invalid link fails the read before it is followed.

GitHub makes 1,000 results accessible when `branch`, `event` or `headSha`
filters a listing. A filtered starting page whose first result would be
beyond them is refused before authentication. A walk ends at the last
accessible page or when GitHub supplies no next link.

The single read requires `id`, a positive safe integer, and sends GET to
`/repos/OWNER/REPOSITORY/actions/runs/ID`. It answers with the run's latest
attempt.

A page holds `{ totalCount, runs }`, with runs in GitHub's order. An empty
page holds an empty `runs`. Automatic pagination returns an ordered array
of page results, including when only one page is available. The single read
returns one run. Each run holds exactly these members:

| Member | Value |
| --- | --- |
| `id`, `runNumber`, `workflowId` | Positive integers. `id` stays the same across reruns. |
| `runAttempt` | A positive integer that counts the run's attempts, or `null` when GitHub reports none |
| `name`, `headBranch` | Text, or `null` when GitHub reports none |
| `path`, `event`, `url` | The workflow file's path, the triggering event and the run's page |
| `headSha` | The full head commit ID |
| `status` | GitHub's state, such as `queued`, `in_progress` or `completed`, or `null` when GitHub reports none |
| `conclusion` | GitHub's outcome, such as `success` or `failure`, or `null` before there is one |
| `createdAt`, `updatedAt` | GitHub's timestamps |

`status` and `conclusion` are not limited to the values listed. GitHub can omit a
run's name and attempt, and each then becomes `null`. A response that omits any
other member, or gives one the wrong type, is malformed.

Repository selection, authorization, API base and authentication are those of
[repository search](#51-github-repository-search), in ordinary runs, REPL entries
and workflow runs. A missing selection, an origin that does not name a GitHub
repository and a repository the host does not admit are refused before a
credential is read, and leave no record.

A missing credential, a transport failure, a redirect and a status other than
200 fail the read. So does a response that is malformed, names another
repository or another run, or holds a run outside the requested numeric
workflow, branch, event or head commit. GitHub alone applies a workflow
filename. A failed read binds and renders nothing, and its error withholds the
provider's body and the transport's own text.

An ordinary run reads afresh. A REPL entry or a retaining run retains each
admitted repository, request and result as one `github_actions_runs` read.
Pagination mode is part of the listing's request identity. Replay validates the
retained page or array of pages against the request and restores it without
a credential or a GitHub request. A later page failure publishes no successful
partial result. Two elements are two reads, so a document that reads one run
again observes its new state.

## 6. Local repository reads

Five read-only components answer questions about the checkout a Repository
selected:

```md
<Git.Files prefix="packages/core/" limit={100} as="files" />
<Git.Changes compare="staged" as="changes" />
<Git.Diff compare="staged" paths={["packages/core/"]} offset={0} limit={4096} as="diff" />
<Git.File commit="HEAD~1" path="packages/core/src/expand.ts" offset={0} limit={4096} as="source" />
<Git.Commit ref={feedbackSha} verify={true} yq=".git_verify_commit_result" as="verification" />
```

Each is self-closing, binds JSON through a required ordinary `as`, and renders
nothing. Which checkout answers is decided exactly as it is for the four
transitions — the Repository in scope and the contextual working directory,
neither of which admits anything — so a `<Dir>` inside a selected `<Worktree>`
reads that worktree, and a read written outside every Repository has nothing to
read.

A selected-checkout `GitQuery` read reaches the same provider instance and the
same implementation slot as the corresponding `Git` transitions.

`<Git.Files>` lists the tracked paths the selected checkout's index holds,
sorted, deduplicated and relative to its repository root. An untracked file is
not in it, the contents of a nested or sibling checkout are not in it, and a
tracked gitlink is one path rather than a traversal. The optional `prefix` is
literal string-prefix matching: it may stop inside a final segment, and `*`, `?`
and `[` match those characters.

`<Git.Changes>` and `<Git.Diff>` take the same three comparisons. `unstaged` is
the index against the working tree, excluding untracked files; `staged` is the
HEAD tree against the index, and the empty tree on an unborn branch; `commits`
compares the trees of the required `base` and `head` commits directly, never
their merge base. Each change is a path, Git's own letter for what happened to
it — `A`, `M`, `D`, `R`, `T`, `U` — and the path a rename came from, or `null`.
`<Git.Diff>` answers the same comparison as unified patch text, with Git's
binary marker, mode metadata and gitlink pointer changes intact: it is a text
window rather than a structured hunk graph. The optional `paths` filter names
literal repository-relative files and directory prefixes, matches a rename on
either of its paths, and selects nothing at all when it is empty — which is
different from omitting it.

`<Git.File>` resolves `commit` once and reads the blob that commit's tree holds
at `path`. The result names the full resolved commit id, so it answers the same
bytes after the working copy has changed and after the branch has moved. A
symbolic link is its own stored link text and is never followed.

`<Git.Commit ref>` resolves `ref` to a commit each time a live read runs, so a
symbolic ref such as `HEAD` names the commit it names at that moment. An invalid
ref, and a ref naming a tree, a blob or a tag of one, refuse as
`invalid-revision`. The read form is self-closing: a `message`, content, or a
paired element with any read prop refuses before a child expands or a provider
is asked, and `verify`, `yq` or `maxBytes` without `ref` refuses the same way.
Its ordinary yq expression — `.` when omitted — is evaluated over the complete
commit before anything is paged:

```ts
{
  sha: string,                                   // full id, 40 or 64 hex
  author:    { name: string, email: string, date: string },
  committer: { name: string, email: string, date: string },
  message: string,                               // exact stored text, untrimmed
  tree: { sha: string },
  parents: { sha: string }[],                    // stored order; [] for a root
  git_verify_commit_result: null | {
    signed: boolean,
    verifier_unavailable: boolean,
    exitCode: number,
    stdout: string,
    stderr: string,
  },
}
```

Names and emails are the stored identity lines exactly, with no mailmap. A date
is ISO 8601 for the stored instant at the stored offset, always written
`YYYY-MM-DDTHH:MM:SS±HH:MM`; an unparseable timestamp or offset refuses rather
than inventing one. Commit text is strict UTF-8: a commit holding another byte
sequence, or naming another `encoding`, refuses as `undecodable-text` and
nothing is replaced.

The binding is the standard selected-value page `{value, next, prev, last}`. A
selected string pages by 4096 code points and a selected array by 20 items;
anything else is one value. Each navigation member is the yq string that reads
that neighbouring page, or `null`. There is no default byte budget. An explicit
`maxBytes` counts the UTF-8 bytes of the compact serialized page, navigation
included, travels with the navigation strings and is replaced by a later
explicit value; a selected object or single item that cannot fit refuses as
`invalid-query`, as does an expression that selects no value or several. A
navigation string names the resolved commit id: following it with a `ref` that
now resolves to another commit refuses as `stale-continuation`, and following it
with that id still pages.

`git_verify_commit_result` is `null` unless `verify={true}`, and then no
verification process runs. When requested, the selected checkout's existing
configured verification runs as `git verify-commit` for the resolved id, and the
result is its exit status and complete standard output and error, decoded as
strict UTF-8 (`undecodable-text` otherwise) and never truncated. `signed` comes
from the commit object's own signature header, never from verifier text.
`verifier_unavailable` is true only for a signed commit whose verification
failed while the program configured for its signature format is not an
executable file; a missing key, an unmatched principal or a bad signature is a
failed verification instead. Git reports facts; the calling Markdown decides
whether a signature is required and what a result permits.

A page of the other four reads is bounded by the caller's own limit: 100 records
or 4096 code points by default, and whatever larger positive safe integer a
caller asks for otherwise. No arbitrary maximum is imposed; the default bounds
what a document binds and a journal retains rather than what Git had to read.
`offset`, `limit`, `length` and a next offset count Unicode code points, so no
window splits a character, and nothing is trimmed. When records or characters
remain, `next` holds the complete arguments of the read that continues it, and
`null` says the observation is complete.

Continuation identifies one complete filtered observation and grants nothing.
The opaque `cursor` a list or text `next` carries is data: a follow-up read
authenticates its Repository and routes to a checkout on its own terms, then
checks that the cursor describes that checkout, that same query and that same
answer. An answer that has changed refuses with restart guidance rather than
combining two observations; a change that does not alter this answer needs no
restart; and raising `limit` between pages is safe. `<Git.File>` needs no
cursor, because its input is already immutable.

Availability is the installed provider's. The shipped Deno and compiled `xmd
run` and `xmd repl` providers answer, as do Bun source and standalone `xmd
run` providers. Bun's retained REPL keeps its existing selection; Node and any
execution without a selected-repository provider refuse, and nothing falls back
to the caller's own filesystem. The vocabulary itself is never hidden or banned
by profile.

A read changes nothing in the repository it reads, and nothing it returns
authorizes anything else: no mutation, no publication, no pull request, no
Agent, no Push evidence and no broader command capability. The existing
`Permissions` surfaces mediate what they already mediate and do not reach these
reads by implication.

What a read may not do, it may not be made to do by the repository's own
configuration. A read runs against isolated Git administration and a contained,
read-only view of the authenticated object database, so the selected checkout's
`.git/config` supplies no external diff program, no text conversion, no content
filter, no file-system monitor, no hook, no credential helper and no transport.
Index-based reads use a private copy of the checkout's own index — discovered
through Git's path query, because a linked worktree has one of its own, and
copied with its own modification time, because that time is what Git's
racily-clean rule compares against. Nothing refreshes, expands or repairs the
source index, and lazy fetching is disabled even while a revision is resolved:
a missing object refuses rather than reaching a remote.

`verify={true}` is the one exception, because what it asks is what the
checkout's own configuration says. Commit metadata still comes from the
contained view. Verification then runs `git verify-commit` from the checkout
root under the caller's inherited environment, so the effective configuration
precedence and relative paths keep their meaning, with the variables that would
locate another repository, index or object store removed, replace objects
disabled, prompting, lazy fetching and optional locks off, and hooks and the
file-system monitor disabled on the command line. The verifier is trusted host
code that the entrypoint selects; no prop, Context value or middleware chooses
it. It configures nothing and installs nothing, and HEAD, refs, the index,
working files and Git configuration are unchanged afterwards.

## 7. Git-host reconciliation

A **Git host** is an external service that owns remote Git repositories and
associated collaboration objects such as branches and pull requests. GitHub is
one Git-host adapter. A Git host is distinct from the local Git capability of §3
and from the Issue provider of §8.

A host that retains external work reconciles Push and pull-request upsert
through one state machine, `reconcileOwnedGitHostEffect()`. An ordinary run
retains nothing: a pull request is observed once, created or updated at most
once inside that execution, and decided by one exact observation afterwards.
Within one invocation the attempt happens at most once; across a process
interruption there is no exactly-once claim.

A Git host need not implement every kind. A plain Git server may support Push
and not pull requests; it says so from observation, before any remote work, and
the boundary refuses that effect without performing or recording anything. There
is no capability discovery and no negotiation: routing selects among installed
adapters, and an unsupported kind is a refusal like any other.

**The request.** Identity is the owner that asked and the site it asked from,
stated by the host. Neither the document nor the provider supplies either
member. The effect supplies a non-empty `kind`, JSON `inputs` and a JSON
`naturalKey` — what the provider looks the effect up by when no local result
exists. Credentials are not inputs and stay inside the provider. The durable
operation is journaled under the type `git_host_effect` and named by a SHA-256
fingerprint of the complete detached request, so a changed kind, input or
natural key diverges rather than consuming the result retained at the same
journal position.

**The decision.** One live attempt observes before it mutates:

```text
definitely absent        → perform, once
definitely compatible    → adopt the observed result
conflicting              → fail
permanently ambiguous    → fail; never duplicate
temporarily unobservable → fail as itself; explicit middleware may retry or suspend
```

Proven absence is the only state that performs, and one attempt performs at most
once. What "absent" means is the effect's own: it says the requested completion
is not there, and it may still carry what *is* — a numbered pull-request update
observes the pull request it is about to change, and a Push that may advance a
branch observes the commit it is about to advance from. The pre-state a
performance retains is that observation, which is how the record says what the
external resource held before this attempt moved it. Temporary unavailability is
neither absence nor conflict, and never authorizes a mutation: a later explicit
attempt starts again at observation.

**The record.** A decision publishes one journal result holding the request, the
normalized pre-state, the normalized observations, the decision — `adopted` or
`performed` — and the normalized result. Replaying it contacts no provider and
installs none, and the retained record is parsed and compared with the request
being made before it is accepted. Conflict, permanent ambiguity and temporary
unavailability publish the same effect's failed result and replay as the same
fixed local failure, rebuilt from its closed name rather than recognized across
loaded copies.

**Routing.** There is exactly one contextual operation, `executablemd.git.host`,
and it routes. It is request-only: public middleware receives one frozen,
one-use routing request describing the complete detached request, may read it,
refuse by throwing, install narrower policy, or delegate that exact request, and
the value it returns is ignored. It receives no credential, no capability, no
answer operation and no phase evidence.

There is one surface rather than two on purpose. A design that selected a
provider on one surface and coordinated the invocation on a second let public
middleware read a credential from the first, take an invocation capability from
the second, and answer a phase itself — and the journal then retained a
completion no provider had produced. Two individually harmless public surfaces
composed into the power to settle a completion, so there is now nothing to
compose.

**Who may author an outcome.** Only an answer the invocation's own terminal
accepted. Each phase builds its own API descriptor under that same stable name:
sharing the name shares the middleware chain, while owning the descriptor owns
the default, and that default is the terminal. The selected provider's handler
is installed at the terminal end of the chain, so its own continuation is the
only route to it; through that continuation the handler has the terminal inspect
the exact request, calls the provider, and submits the answer, which the
terminal parses before recording. A short circuit, a forged return, a
substituted or replayed request, a look-alike private message and a
reconstruction of the stable name all reach the provider's handler or the public
refusing default, and complete nothing. A throw after an accepted answer cannot
replace it.

A conflict, an ambiguity or an unavailability so accepted is the effect's
recorded failure. Everything else that can raise on the way — routing
middleware, the provider handler, the provider's own body, an unsupported effect
kind — is the boundary failing: it publishes nothing, ends the execution, and is
reported as one fixed cause-free failure that repeats no message, payload, cause
or stack from whatever raised it. Which of the two a raised failure is, is
decided by the attempt's own record of what it authored, by object identity,
never by a name or a class received from replaceable code — otherwise a routing
handler could raise a conflict and retire the effect as conflicted without a Git
host ever being asked. Fail-stop rather than a bare refusal, because a live
operation that appended nothing would leave the next one to append at its
journal position. A malformed value actually submitted to the terminal remains
the distinct local protocol failure, which likewise publishes nothing.

**What the provider may be given that the request does not carry.** A Git-host
effect sometimes needs live local access the frozen request cannot describe. A
Push needs the Git objects its commit is made of, the destination it is
authorized to reach, and — when that destination already names a commit — the
one place it may prove the two are related. All of it travels as an
**object-source attachment**: adapter-private composition data the trusted host
builds for exactly one reconciliation, holds in the selected provider's own
closure, and disposes with that invocation.

An attachment is authenticated against the Repository selection it belongs to
before it exists. What it grants access to is authenticated too, and separately:
the local state behind an attachment can name further state, so the graph a
provider could traverse through it is proven contained before the attachment is
first used. That proof is the live provider's first act and happens on no other
path — a completed replay reaches no provider, so it derives and parses its
retained record without performing it. A graph that leaves what the host
authenticated is a boundary failure like any other: it publishes no outcome,
exposes no authored path, and ends the execution.

An attachment is never a durable input, never part of the natural key, and never
visible to routing: the public surface carries the frozen JSON request and
nothing else, so no middleware receives a locator, a host path, a credential, an
object database or a function.

**Cancellation.** Cancellation tears down the provider call, publishes no
invented completion, and is never reported as Git-host unavailability.

**The journal.** Every description and result crosses the existing
pre-persistence secret filter. There is no side journal, table, raw provider
log, payload cache or alternate persistence route.

No separate local `started` and `completed` journal protocol is required. A
missing result causes reconciliation under the same deterministic identity.

## 8. Issues

Under an ordinary run `<Issue>` reaches the configured transport under the host
ceiling and retains nothing: an upsert presents an idempotency key derived from
that execution's own opaque invocation identity together with the engine's
expansion identity.

A REPL entry retains its issue work and names it after the entry. One durable
boundary encloses the operation; inside a live attempt the entry's own policy
composes `IssueOperations` — so a document's own middleware answers, transforms,
refuses and delegates there as it does anywhere — over a transport-facing
default that reaches the `IssueApi` provider. The composed answer is what the
record holds, and a middleware answer is that composition's outcome rather than
proof that a service was touched. A completed replay reaches none of it: not the
middleware, not the transport, not the configuration and not a credential.

An **Issue provider** is an external service that owns a collection of issues.
GitHub and Atlassian Cloud are Issue-provider adapters.

This is a boundary of its own rather than a kind inside §7, and the reason is
not layering taste. An Issue provider does not necessarily own a Git repository:
Atlassian issue tracking owns none, so an Atlassian issue cannot truthfully
execute or persist as a `git_host_effect`. `<Issue>` therefore has its own
contextual operation and its own durable effect type. What it reuses from §7
is the shape of the reconciliation — observe before mutating, adopt a compatible
completion, perform a proven absence once, refuse conflict and ambiguity —
applied inside a provider rather than by a shared state machine. What is
Issue-owned, and therefore an Issue compatibility boundary, is the stable API
name, the two normalized requests, the results and the durable effect type.

**The component.** `<Issue>` asks one of two questions, and which one it is
asking is decided by its own shape. Its declared props are exactly:

```ts
interface IssueProps {
  /** The issue to read. Its presence selects the read form. */
  readonly url?: string;
  /** The issue's title. Its presence selects the upsert form. */
  readonly title?: string;
  readonly tags?: readonly string[];
  readonly assignee?: string;
  /** The only provider allowed to handle a read. */
  readonly provider?: string;
}
```

A self-closing invocation with a `url` **reads** the issue that URL names:

```md
<Issue url={finding.issue} as="issue" />

It is still called “{issue.title}”, and it is assigned to {issue.assignee}.
```

A paired invocation with a `title` **upserts**, and its rendered content is the
description:

```md
<IssueTracker url={props.tracker}>
  <Issue title="Retry the publish step on a 5xx" tags={["reliability", "publish"]} as="issue">
    The publish step failed twice in a row on 503. {finding.evidence}
  </Issue>
</IssueTracker>

Recorded at {issue.url}.
```

There is no `description` prop. An upsert files what the document wrote, so the
description is the content, rendered before the request is made.

`tags` defaults to an empty array and is normalized by removing duplicates and
sorting by code point, because tag order is not issue identity. `assignee`
defaults to no assignee and is an opaque provider account identifier that no
provider translates through another directory. There is no `repository`,
`token`, `finding`, `disposition`, `pullRequest`, `rationale`,
`dependencyImpact`, `intendedTiming`, `label`, `milestone`, `project`,
`comment`, `close` or approval prop. Both forms render nothing and bind
through `as`.

**Form before anything else.** The element decides which question it is asking
from its own shape, and it decides before the tracker is read, before any
provider is asked anything and before an `issue_effect` record exists. Each of
these is refused there:

- `url` and `title` together — it is not both, and it is not a preference;
- a `url` with content — a read renders nothing and changes nothing, so content
  it would discard in silence is refused rather than dropped;
- a `url` with `tags` or `assignee` — a read changes nothing about the issue it
  reads;
- a `title` with no content — an upsert files the issue its content describes;
- a `title` with `provider` — an upsert takes its discriminator from the
  tracker; and
- neither `url` nor `title` — it is neither form.

Deferral classification, typed approval, PullRequest provenance, rationale,
dependency impact and intended timing are the document's policy. A document
expresses them through ordinary document structure or `IssueApi` middleware
before it delegates the generic request. The primitive neither classifies a
finding nor publishes an approval suspension.

**The context, and which form needs it.** An upsert requires one nearest lexical
Issue context, because filing an issue needs a container to file it in. A read
does not: the URL it was given is the identity, and a tracker written around a
read has nothing to add to it. Under `xmd run`, and under any host that supplies
no default, an upsert outside any context refuses before a provider is asked,
whatever repository is selected. A REPL entry supplies a default there, on the
terms of
[the REPL specification](repl-spec.md#the-issue-an-entry-filed-and-the-one-it-read).

```ts
interface IssueTracker {
  readonly url: string;
  readonly provider?: string;
}
```

It is shared across loaded copies under the stable namespaced name
`executablemd.git.issue-tracker.current`. It is replaceable composition data,
not permission: installing or replacing it requests a target for lexical
descendants and grants no network access, credential, provider or permission to
mutate that target.

`url` is a credential-free URL naming the container new issues are created in —
a GitHub repository issue collection, an Atlassian project. It is canonicalized
before the request is made and retained in canonical form. The context, not the
component, owns this deployment choice. A nested context replaces the whole
target for its descendants; parent and child members are never merged, and
leaving the nested context restores the enclosing one whole.

IssueTracker URL canonicalization refuses credentials, a query and a fragment
rather than stripping them, so normalization cannot silently change the authored
target.

`provider` is the explicit discriminator. Provider names are stable lower-case
strings; the initial names are `github` and `atlassian`.

A discriminator is stated once, in the place that owns the deployment choice. An
upsert takes it only from the tracker. A read has no tracker, so it carries its
own optional `provider` prop. Saying it in both places would be two statements
to keep in agreement.

**No central resolution.** The host does not map URLs to providers. There is no
registry, no resolver, no routing protocol, no phase API and no private
terminal, and nothing between the element and the installed middleware decides
anything. A request is offered to the chain, and each provider answers the same
question for itself: with no discriminator, do I recognize this URL, and with
one, is it my name? Each provider answers that independently for `read` and for
`upsert`; recognizing one is not recognizing the other.

Recognition is deliberately narrow. GitHub middleware recognizes `github.com`
and nothing else, because a self-hosted deployment has the same path shape under
another host name — which is exactly the case an explicit discriminator exists
for. Once named outright, a provider validates the URL by its shape rather than
by its host.

**A provider that matched owns the answer.** Its validation and its refusal are
final: it does not delegate after matching, and no provider catches the base
error to implement a fallback. A refusal ends the request rather than starting a
search for another provider, because a search is how a document that named one
service quietly reaches a different one.

A request every provider delegated reaches the operation's own base error,
`NoIssueProvider`, unchanged. It names the URL and the discriminator, which are
the document's own words and the thing an author has to fix, and it
distinguishes a URL nobody recognized from a name nobody answers to.

**The host ceiling.** The trusted host installs an adapter-private target
ceiling beside provider credentials. A provider that has matched a request
admits its canonical URL and discriminator against that ceiling *before* it
opens a connection. A tracker and any nearer middleware select and narrow within
it and can never widen it. A target outside the ceiling fails locally, sends
nothing, and settles no Issue outcome. This is what keeps a replaceable context
from being a grant.

The canonical URL and the discriminator are part of the normalized durable
request. Credentials, endpoints derived from credentials, transports and raw
provider payloads are not context values and stay in the matched provider's
per-invocation closure.

**One operation, two members.** Both forms are reached through exactly one
stable contextual operation, `executablemd.git.issue`:

```ts
interface IssueApi {
  read(url: string, options: IssueReadOptions): Operation<IssueDetails>;
  upsert(issue: IssueInput, options: IssueUpsertOptions): Operation<IssueReference>;
}

interface IssueReadOptions {
  readonly provider?: string;
}

interface IssueUpsertOptions {
  readonly url: string;
  readonly provider?: string;
  readonly idempotencyKey: string;
}
```

A provider is ordinary middleware around that operation. It carries no
power to settle a completion: there is nothing it can be handed that only it may
author, and nothing it can be asked that a plain `IssueApi.around(...)` handler
could not be asked.

**The envelope.** Where a host retains issue work, both forms are durable under
one effect type, `issue_effect`, whose record carries an operation discriminator
so that the two are never confused for one another. A read and an upsert at one
position are different questions, and a name that could be either would let a
read consume an upsert's retained result.

The envelope guarantees that the call happens at most once per position, that a
replay returns the retained result without reaching `IssueApi` at all — and
therefore without any network access — and that a changed request diverges
rather than consuming another request's result. The complete request
fingerprint, which is what the durable operation is named by, covers the
operation, the owner, the site, the canonical URL, the discriminator and,
for an upsert, the title, the description, the normalized tags and the assignee.

**Only an upsert has an idempotency key.** A read changes nothing, so there is
nothing for it to perform twice and no mark for a provider to carry. An upsert
derives its key from the operation, the canonical target and the owner and site
the host stated. Neither the document, the tracker, middleware nor a provider
supplies any member. Title is never identity.

The envelope does not guarantee that the *service* was touched once: that is the
provider's, and the key is what this side hands over so the provider can make it
true. An attempt interrupted after the service accepted its issue leaves no
journal entry, and the next attempt presents the same key.

**Reconciliation belongs to the provider.** Observing before mutating, adopting
a compatible issue, creating once, recovering an interrupted creation, and
refusing conflict, permanent ambiguity and temporary unavailability are all
knowledge about what a particular service can prove. A provider carries the
idempotency key wherever its service can hold a mark, which is how "already
created" is answered without a local record. Nothing it could not observe ever
becomes absence, because that is the one mistake that files a second issue. A
transport that will not answer, two issues carrying one key's mark, that mark on
an issue in another container, and that mark on a closed issue are each their
own refusal and none of them is absence.

**The journal.** The filtered `issue_effect` record retains the operation, the
normalized request a document made, and the normalized public result. It retains
no credential, provider payload, provider-specific endpoint, provider-owned
identity, origin marker or host-local path. The mark a provider writes lives on
the service, and the key it is derived from stays with the host; retaining the
mark as well would put a host's internal identity into the document that asked
the question.

**The provider contract.** An Issue provider normalizes its service into the
common fields: `title`, `description`, a set of `tags` and an optional
`assignee`. GitHub maps tags to labels and the assignee to a login. Atlassian
maps tags to labels and the assignee to its account identifier.
Provider-specific features — GitHub milestones, Atlassian issue types,
components, priorities, workflows and projects — are outside this primitive; an
integration expresses them through its context or middleware without widening
the portable component contract.

**The results.** Each form binds provider-neutral stable evidence, and they are
deliberately not the same shape:

```ts
interface IssueDetails {
  readonly url: string;
  readonly title: string;
  readonly description: string;
  readonly tags: readonly string[];
  readonly assignee: string | null;
}

interface IssueReference {
  readonly url: string;
}
```

A read binds what the issue says, because reporting is what it was asked for. An
upsert binds a reference, because a URL is the whole of what filing an issue
tells the document that asked. Neither carries an issue number, a Repository
identity, a PullRequest reference, a provider discriminator, a provider-owned
identity, a reconciliation decision, a provider payload or a live snapshot. The
discriminator stays in the normalized record, and the adopted-or-performed
decision stays journal evidence. Provider state and later edits are separate
reads.

**The adapter.** The GitHub Issue middleware lives in `@executablemd/git` and is
installed with the rest of the Plugin. The host supplies the execution mode.
The middleware reads configuration when an invoked issue operation matches it.

An ordinary run uses `XMD_WORKFLOW_GITHUB_ISSUES`, which specifies a
repository ceiling and an optional API endpoint. Invalid configuration fails.
With no configuration, the request reaches `NoIssueProvider`. A target outside
the ceiling fails before the adapter opens a credential or sends a request.

REPL admits recognized targets without a repository ceiling. It selects the API
base from `XMD_REPL_GITHUB_BASE_URL`, then the CLI setting
`--github-base-url`, then `https://api.github.com`. URL matching and validation
apply independently of the API base. A `github.com` issue URL can therefore
address a GitHub Enterprise API endpoint. All modes use the same authentication
and operation permissions.

## 9. Ambient host authentication

A document reaches a private clone or a protected remote wherever the equivalent
local Git command reaches one, with no XMD-specific credential setup. That is a
property of the machine the run is standing on, not of the run: authentication
is a live host input and is never retained.

**The credential belongs to one invocation, and to the adapter alone.** The
trusted native host adapter retains one HTTP credential in memory for one live
provider invocation, acquired lazily after the Repository, locator, checkout and
ceiling checks that operation requires. It is exposed only to that invocation's
own Git and helper children, through private child-process environment, and the
reference is released when the invocation ends.

A provider-owned helper is what Git runs. It answers one exact locator — scheme,
host with its explicit port, and full repository path — so a transport that was
redirected somewhere else receives no credential and fails closed. The transport
does not follow a redirect at all: Git carries a credential it already holds
across a same-host redirect, which an exact-locator refusal alone cannot
prevent, and a redirect is a destination the run never authorized. `store` and
`approve` do nothing and reach no ambient helper or credential store. `erase`
for the exact locator writes a fixed, nonsecret invocation-local marker and
nothing else; an `erase` about anywhere else does nothing, so a redirect cannot
manufacture a rejection. The marker is how a refused identity is told from an
absent one, and both are authentication unavailability.

Transport Git resets ambient credential helpers and installs only the
provider-owned one. No ambient `credential.*` definition or value is copied into
its arguments, and neither the credential nor the locator nor the marker appears
in a launcher, a command line, a URL or retained configuration.

On Bun, the launcher starts the credential helper in its private directory.
The checkout cannot supply the helper’s startup configuration.

Only what the adapter directly observes is infrastructure: an acquisition
process that could not be started, a launcher that could not be installed, a
marker read that failed for any reason other than the marker's absence, and a
teardown removal that failed. Those are the host failing to provide a mechanism,
and they end the execution.

The absence of a helper signal proves nothing. There is no readiness handshake,
no preflight and no channel to the helper: the run cannot tell a helper that
declined from one that never started, and it does not try. An acquired
credential with no rejection therefore keeps whatever classification the
Repository or Push transport would ordinarily have — a locator that could not be
used stays that, and a host that could not be reached stays unreachable. Missing
or incomplete credentials, and an exact rejection, remain authentication
unavailability.

What the published entrypoint offers is what a *host* owns: which issue tracker
it authorizes, and how it assembles its own credential helper. The leaf
substitutions a suite needs — the Git subprocess, the temporary directory, the
Git-host transport — do not cross it. A `RepositoryHost` sees every Git
invocation and an authenticated one carries the credential's attachment, so a
package a document loaded must have no way to install one, and no way to reach
the options that would accept one. Those remain reachable only from inside the
package, where the suites that need them live.

The helper contract is assembled for Deno source, Bun source, compiled Deno,
and standalone Bun hosts. Which one applies is stated by the runtime entrypoint
rather than inferred from an executable's name, and the mode it dispatches is
internal: it runs before any public parsing and appears in no help or public
grammar.

**What is borrowed.** The shipped ordinary hosts guarantee the equivalent local
operation only when that operation can authenticate non-interactively through
one of three host-owned mechanisms:

- **SSH Git transport** uses the exact ambient SSH agent the trusted host
  selects. `HOME` is still the disposable materialization, so no key file and no
  `~/.ssh/config` on the machine is reachable; the agent socket is named outright
  and, with no agent, the run refuses rather than searching. Host verification is
  never disabled — the host separately selects the invoking user's known-host
  material, and an unknown host is an ordinary refusal.
- **HTTP Git transport** uses the invoking user's own credential helper chain,
  queried once for the complete admitted credential-free locator — scheme, host
  with its explicit port, and full repository path — with prompting and both
  askpass hooks off and `credential.useHttpPath=true` forced. An answer whose
  protocol, host or path differs from the request has not authorized it, and one
  that omits the path is an answer about the server rather than the repository.
  What comes back is retained by the adapter for this invocation alone.

- **GitHub API transport** uses `GH_TOKEN`, then `GITHUB_TOKEN`, then the token
  `gh auth token --hostname github.com` returns. A variable that is set but empty
  is an explicit absence and stops the search. Every shipped Deno GitHub adapter
  — pull request (§4) and the issue read/upsert provider (§8) — shares these
  sources and this order; their ceilings, routing, reconciliation and durable
  records remain distinct and unchanged.

A helper may perform its own provider-defined refresh while answering. The
provider never terminal-prompts and never launches an environment-selected
askpass program, and it copies no `credential.*` configuration onto a command
line.

**When it is opened.** Lazily, and per live provider invocation: after the
Repository and locator admission checks that operation requires, shared by that
invocation's observations and its mutation so both go out under one identity,
and disposed with the invocation. A later attempt on an interrupted request
opens its own. The invocation keeps the exact admitted locator as its
destination. A request for another Repository opens a separate exact-locator
session; what one session stands on is never carried forward as admission for
another. Host helpers remain free to return the same account for several
locators according to their own policy.

**What still cannot decide anything.** The native Git command still runs in the
provider-built environment and, for Push, in the provider-owned control
repository. A checkout's `.git/config`, caller Git configuration, caller SSH
configuration, URL rewrites, hooks, signing programs, filesystem monitors, push
URLs and transport programs remain unable to select behavior —
`credential.helper` and `core.sshCommand` join that family, fixed on the command
line where they outrank every configuration file, for every invocation that
transports to a remote. Authentication material, helper output and Git-host CLI
output remain invocation-local and never enter arguments, document-visible
context, durable identity, the journal, rendered output, diagnostics or failure
causes. Repository identity continues to retain the credential-free locator and
its fingerprint, never a credential or a credential-source identity.

**What it never does.** A missing, rejected or unreadable credential is ordinary
live refusal or unavailability, and stays distinct from locator invalidity and
from remote absence: a transport that carries an identity, attempted with no
mechanism to prove one, is refused under its own `authentication-unavailable`
word, decided from whether an identity was acquired and whether the transport
rejected it, rather than from anything Git printed. A configured helper that
answered nothing is not authentication, and a transport that then fails is
unavailability rather than an invalid locator. It never proves remote absence
and never authorizes, adopts or records completion. A completed Repository,
Push, pull request or Issue replay reaches no authentication mechanism and no
remote. An interrupted external effect reacquires the authentication currently
available to its host and reconciles under its existing durable request and
natural key.

There is no public `Git.Fetch` here. The shipped Git scope is Repository clone
and its remote reads, plus `Git.Push` observation and mutation; a future public
fetch operation requires its own language and durability contract.

## 10. Package boundaries

`@executablemd/git/api` is the sole export route for the contextual APIs
`Repository`, `RepositoryContext`, `Git`, `GitQuery`, `PullRequestAPI`,
`IssueApi`, `IssueTrackerContext` and `GitHost`, their named interfaces and
identities, base refusals, direct operations and accessors, and interface types.
The package root exports the Plugin and its profile predicate, component
registrations and definitions, durable effect identifiers, errors and record
parsers. `@executablemd/git/deno` exports the host adapters;
`@executablemd/git/credential-helper` is the standalone program spawned by Git.
Each API is published from exactly one route and is not re-exported from
another.

`useDenoRepositoryOperations()`, exported by `@executablemd/git/deno`, gives a
host that retains its own state a handle over native Git. It is not a contextual
API: no middleware sees it and no document reaches it. Its methods take and
answer paths, identities, object ids and normalized results, and none of them
answers with a Git host, session, credential or command runner. It acquires
nothing until a method needs it.

`createWorktree(repositoryDirectory, checkoutDirectory, branch, base)` creates
one linked checkout at exactly `checkoutDirectory` and answers `{ commit }`, the
commit it was created at. It follows §2.2's branch rules: an existing branch is
checked out, and a missing one starts at `base`, or at the repository
directory's current commit when `base` is absent. A refusal is a `GitRefusal`
whose reason is `unresolved-base`, `branch-checked-out-elsewhere` or
`unusable-repository`.

The caller owns both directories. It creates the checkout's parent, keeps anyone
else out of the repository, and makes every sibling checkout present first,
because Git treats an absent one as abandoned. The method takes no lock, writes
no sidecar and undoes nothing, so after a refusal or a cancellation the caller
discards what it was working in. `selectWorktree()` remains the managed
selection of §2, with its own layout, sidecar and reuse rules.

`inspectRepository(directory)` answers what the repository at `directory` says
it is, so a host can compare its own copy of a checkout with the identity it
retained. A `RepositoryInspection` has three members:

| Member | Meaning |
| --- | --- |
| `commonDirectory` | The canonical common Git directory. A linked worktree answers its repository's. |
| `objectFormat` | `sha1` or `sha256`, or `undefined` for any other algorithm |
| `originFingerprint` | The §2.1 locator fingerprint of the configured `origin`, or `undefined` when there is none |

It answers `undefined` when Git finds no usable repository there. A directory
that does not exist is an error, not `undefined`. The working tree is not
consulted, so `core.bare` and `core.worktree` change nothing. The configured URL
is never returned, because it can carry a credential.

A linked worktree can configure an `origin` of its own, and the method answers
for the directory it is given. A caller that means the repository's origin asks
about the repository's directory. Each call runs two local Git commands, or one
when there is no repository. It contacts no remote, and it decides nothing: the
caller compares and refuses. It does not check HEAD or that any commit is
present; `resolveCommit()` and `commitPresent()` answer those.

`useProjectItems(retained?)` installs the reads of §§5.2 and 5.3 for the calling
scope and everything below it. Without an argument they are an ordinary run's:
performed afresh, with no project list, at `https://api.github.com`. A host that
retains them passes a `RetainedProjectReads`:

| Member | What the host answers |
| --- | --- |
| `owner()` | `{ runId }` or `{ entryOwner }`, whichever history the read belongs to. It names the retained effect. |
| `baseUrl(target, element)` | The API base for this project, or `undefined` for the default. Throwing refuses the project. |
| `watch` | Whether `<Project.Items watch>` may wait here |

`baseUrl()` is asked on every read and on every replay. Its refusal comes before
the retained record is restored and before a credential is read or a request is
sent. An answer that is not a usable API base refuses at the same point. The host
decides which projects are allowed and where the API is. The Git package keeps
the transport, the credential and its session, and hands none of them to the
host.

`projectTarget(value)` parses a project URL into a `ProjectTarget`: its canonical
`url`, and the API `path` it is read at. Case and one trailing slash do not
matter. Anything else answers `undefined`. A host compares its own list by `url`,
so one grammar decides both the list and the read.

`useRetainedGitHubReads(retained)` installs the pull-request reads of §4, the
check logs of §4.5, the search of §5.1 and the workflow-run reads of §5.4 for the
calling scope and everything below it, for a host that retains them under one
run. The Git package keeps the policy: the `allowed` list and `endpoint` of
`XMD_WORKFLOW_GITHUB_PULL_REQUESTS`, the credential, the requests, and the
construction and validation of the `pull_request_read`, `github_search` and
`github_actions_runs` records. A host cannot state any of these. What it does
state is a `RetainedGitHubReads`:

| Member | What the host answers |
| --- | --- |
| `owner()` | `{ runId }`, the run a read or search belongs to. It is asked once each is admitted. |
| `repository(selection, element)` | The locator the host retains for a selection it recognizes, or `undefined` when there is none. Throwing refuses the search or workflow-run read, and `element` is the element a refusal names. |
| `logs.project` | The root that a log's directory is relative to. It is part of each log effect's name, so a host keeps it the same for a run's whole life. |
| `logs.retain` | A `CheckLogRetention`: the durable effect that commits a log's file and its receipt together |

A read or search the list does not admit is refused before `owner()` is asked,
so it leaves no record, reads no credential and sends nothing. A search or
workflow-run read asks `repository()` before it reads the list.

`logs.retain(description, publish)` answers with the effect for one log. Inside
it the host calls `publish(write)` with the write that belongs to the
transaction it is about to commit, and retains the answer as the receipt. If
that commit is refused, neither the file nor the receipt remains. The check for
an admitted pull request, the download and its verification run inside
`publish()`, so what they refuse is an error receipt.

Each read, search and log opens its own session and reads its own credential.
The configuration is read on first use and shared by all of them. The host is
handed no transport, session or credential. A REPL entry keeps its own
installers (§§4.5, 5.1 and 5.4).

The repository and local Git seams have these identities and operation members:

| API | Contextual identity | Operations |
| --- | --- | --- |
| `Repository` | `executablemd.git.repository` | `select`, `worktree`, `ambient` |
| `RepositoryContext` | `executablemd.git.repository.current` | `current` |
| `Git` | `executablemd.git` | `switch`, `add`, `commit`, `push` |
| `GitQuery` | `executablemd.git.query` | `resolve`, `root`, `format`, `read`, `files`, `changes`, `diff`, `file` |

The pull-request and Issue identities and `read`/`upsert` members remain those
of §§4.3 and 8. `IssueTrackerContext` supplies the `current` accessor under the
identity in §8; `GitHost` supplies `route` under the identity in §7.

Retired public Git import names do not resolve, and retired contextual
identities intercept no operations; neither has a compatibility alias. Existing
internal `Composition` provider-installer, error-class and serialized-refusal
names remain unchanged.
