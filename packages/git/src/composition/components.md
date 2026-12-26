Long-form documentation for the repository-composition components.

Components for working with repositories, branches, pull requests, workflow runs
and issues from inside a document. They are mostly *regions*: `<Repository>` and
`<Worktree>` establish where the work happens, and the `Git.*`,
`PullRequest.*` and issue components act inside whatever those established.
`<Dir>` works the same way inside them and is canonical core's, so it is
documented with the components core owns.

The pattern to hold onto is that a document says *what* it wants — this
repository, this branch, this commit — and the components decide whether that
means creating something or using what is already there. Running one twice does
not make two.

## Repository

Clones a repository, or uses the clone already there.

```mdx
<Repository name="project" url={props.repository}>
…
</Repository>
```

A region: its content runs with that repository as the working directory.
`name` identifies the checkout across runs, so a second run reuses the first's
rather than cloning again, and `url` says where it comes from.

The checkout survives the run. Nothing here deletes, resets, cleans or repairs
one — a document that wants a clean tree asks for it explicitly.

## Worktree

Creates a linked checkout, or uses the one already there.

```mdx
<Worktree name="review" branch="issue-643">
…
</Worktree>
```

A region, expanding its content in the worktree. Use it to work on a branch
without disturbing the main checkout — two worktrees of one repository can be on
two branches at once, which is what makes a document that reviews one branch
while building another possible.

`as` captures the path of the linked checkout, for a step that needs to name it.

## Git.Switch

Switches to a branch, creating it if it does not exist.

```mdx
<Git.Switch branch="release/1.4" base="main" />
```

`base` says what a *new* branch starts from; it is ignored when the branch
already exists, so the same element is correct on the first run and on the
tenth. Self-closing, and it renders nothing.

## Git.Add

Stages paths for commit.

```mdx
<Git.Add paths={["packages/core", "deno.lock"]} />
```

`paths` is a list, so one element stages everything a step produced. Staging is
explicit rather than implied by `<Git.Commit>` because a document that commits
everything it happens to have touched is a document that commits surprises.

## Git.Commit

Commits what is staged, or reads a commit that already exists.

```mdx
<Git.Commit>Prepare 1.4</Git.Commit>
<Git.Commit message="Implement the change" as="sha" />
```

The content is the commit message, so a message can be as long as it needs to be
and can interpolate what the document learned. Commits only what `<Git.Add>`
staged, and `as` binds the new commit's full object id.

Write `ref` to read instead. The read is self-closing, and `as` binds one page of
what `yq` selected from that commit:

```mdx
<Git.Commit ref={feedbackSha} as="commit" />
<Git.Commit ref={feedbackSha} yq='pick(["sha", "tree", "parents"])' as="facts" />
<Git.Commit ref={feedbackSha} verify={true} yq=".git_verify_commit_result" as="verification" />
```

`ref` resolves when the read runs, so `ref="HEAD"` reads whichever commit HEAD
names at that moment. `yq` is evaluated over the whole commit, which has this
shape:

```ts
{
  sha: string,
  author:    { name: string, email: string, date: string },
  committer: { name: string, email: string, date: string },
  message: string,
  tree: { sha: string },
  parents: { sha: string }[],
  git_verify_commit_result: null | {
    signed: boolean,
    verifier_unavailable: boolean,
    exitCode: number,
    stdout: string,
    stderr: string,
  },
}
```

Names, emails and the message are exactly what the commit stores. A date is the
stored time at its stored offset, such as `2023-11-15T03:43:20+05:30`. Parents
keep Git's order, and a root commit has none. A commit whose text is not UTF-8 is
refused rather than repaired.

Leaving `yq` out reads `.`. The page is `{value, next, prev, last}`: a selected
string comes 4096 characters at a time and a selected array 20 items at a time,
and `next`, `prev` and `last` are the `yq` values that read the neighbouring
pages, or `null`. Pass one back as `yq` with the same `ref`. Anything else, such
as an object, comes back whole. `maxBytes` limits the page's serialized size, and
a selection that cannot fit asks for a narrower `yq`. A `yq` that selects nothing
or several values is refused.

A page is about one commit. Following its `next` after `ref` has moved to another
commit is refused, and passing the commit's own `sha` as `ref` keeps paging it.

`git_verify_commit_result` is `null` unless you write `verify={true}`. Then this
checkout's own `git verify-commit` runs, under its configured signature format,
trust settings and installed verifier, and nothing is configured or installed for
it. `exitCode`, `stdout` and `stderr` are Git's complete receipt. `signed` says
whether the commit carries a signature at all, so a signed commit that failed
verification still says `true`. `verifier_unavailable` says the configured
verification program is not installed, which is different from a signature Git
rejected. Your Markdown decides what a result permits:

```mdx
<Git.Commit ref={feedbackSha} verify={true} yq=".git_verify_commit_result" as="verification" />
<If condition={verification.value.exitCode !== 0}>
  <Fail message="The feedback commit did not pass this checkout's signature verification." />
</If>
```

## Git.Push

Publishes the current branch.

```mdx
<Git.Push />
```

Self-closing. Pushes the branch the working tree is on, to the remote the
repository was cloned from — so which branch is decided by `<Git.Switch>` above
it rather than repeated here.

## Git.Files

Lists the tracked files of the repository in scope.

```mdx
<Git.Files prefix="packages/core/" limit={100} as="files" />
```

`as` is required: this is a read, and the paths are the result. Only tracked
files are listed — an untracked file, and anything inside a nested or sibling
checkout, is not part of this repository's index and does not appear. `prefix`
is literal text, so `packages/co` lists everything whose path starts that way
and a prefix containing `*` matches a path with a `*` in its name.

A page holds 100 paths unless you ask for more, and `next` holds the complete
arguments of the read that continues it — pass them straight back. When the
listing has changed in between, the continuation says so and asks you to start
again rather than stitching two different answers together.

## Git.Changes

Reports what changed, path by path.

```mdx
<Git.Changes compare="staged" as="changes" />
<Git.Changes compare="commits" base={release.commit} head="HEAD" as="shipped" />
```

Three comparisons: `unstaged` is the index against the working tree, `staged` is
HEAD against the index, and `commits` compares the two commits `base` and `head`
name directly — not their merge base. Each change carries Git's own letter for
what happened to it, and a rename carries the path it came from, so a document
can tell a move from a delete and an add.

`paths` narrows the result to literal files and directories. A rename matches on
either side, and `paths={[]}` selects nothing at all — which is different from
leaving it out, and means it.

## Git.Diff

Reads the patch one comparison produces.

```mdx
<Git.Diff compare="staged" paths={["packages/core/"]} offset={0} limit={4096} as="diff" />
```

The same three comparisons as `<Git.Changes>`, answering with unified diff text
instead of a list. A window holds 4096 characters unless you ask for more, and
`length` is how long the whole patch is, so a document can tell how much it has.
Binary changes keep Git's binary marker and a mode change shows as patch
metadata: this is the patch, not a summary of it.

Use it to show a reviewer what a comparison contains. For deciding *which*
files to look at, `<Git.Changes>` answers that with a list rather than text to
search.

## Git.File

Reads a file as one commit holds it.

```mdx
<Git.File commit="HEAD~1" path="packages/core/src/expand.ts" offset={0} limit={4096} as="source" />
```

The commit's own bytes, not the working copy — which is what lets a document
compare what shipped with what is there now, after somebody has already edited
the file. The result names the full commit id the revision resolved to, and a
continuation stays on that exact commit even if the branch moves under it.

A window holds 4096 characters unless you ask for more, counted so that a
character is never split across two reads. A path the commit does not hold, a
directory, and a file that is not text each refuse and say which it was.

## PullRequest

Read a pull request, or create or update one after publishing its branch.

```mdx
<PullRequest url={url} as="pr" />
<PullRequest url={url} yq=".body" as="description" />
```

The first read binds the complete documented record in pr.value. The second
binds one page of its exact description in description.value. Both bind the
standard page {value, next, prev, last}. Follow a navigation value by passing it
as yq on another read of the same URL. Omit as to render that page as JSON.

A read needs no Repository or Git.Push. The configured provider decides which
URLs the host permits it to read.

```mdx
<PullRequest title="Prepare 1.4" as="pullRequest">
What changed, and why.
</PullRequest>
```

The paired form uses its content as the body and requires as. An empty pair is
an intentional write. Write Git.Push first; the paired form uses this execution's
own publication evidence to create or update the PR. Its bound result is the
settled write identity, including the PR number, URL, head and base SHAs.

See git-spec.md §4 for the full record, form rules, selection
and paging contract.

## PullRequest.Reviews

Reads the reviews on a pull request.

```mdx
<PullRequest.Reviews url={pullRequest.url} as="reviews" />
```

`as` is required: this is a read, and the reviews are the result. Use it to let
a document act on what people said — hold a release until an approval lands, or
collect the changes a reviewer asked for.

## PullRequest.Comments

Reads the comments on a pull request.

```mdx
<PullRequest.Comments url={pullRequest.url} as="comments" />
```

Comments rather than reviews: the discussion, including comments that carry no
verdict. `as` is required.

## PullRequest.Checks

Reads the check results on a pull request.

```mdx
<PullRequest.Checks url={pullRequest.url} as="checks" />
```

`as` is required. This is what a document branches on when it should only
proceed once CI is green — read the checks, then decide, rather than merging and
hoping.

```mdx
<PullRequest.Checks url={pullRequest.url} watch as="checkResult" />
```

In a REPL entry, `watch` pins the first head it sees and polls for settled
checks, showing progress live. Supply `timeoutSeconds` to set a deadline.
The watch binds `{ outcome, reason?, headSha, checks }`.
`outcome` is `success` or `failure` once every check has settled — skipped and
neutral pass, and one failure fails — or `incomplete` with a `reason` of
`timeout`, `head-changed` or `read-error`. Branch on `outcome` before filtering
`checks`: an empty list of failures can mean CI is still running.

Add `logs` to save logs for completed GitHub Actions jobs whose conclusion is
`failure`.

```xmd
<PullRequest.Checks url={pullRequest.url} logs="evidence" as="result" />
```

With `logs`, a snapshot binds `{checks, logs}`. A settled REPL watch includes
`logs` with its usual result. Download receipts and errors leave the CI
conclusions intact. Each downloaded log uses a run, attempt, and job filename.

## GitHub.Search

Search the selected GitHub repository for issues or pull requests.
Use GitHub qualifiers in `query`, including one of `is:issue` and `is:pr`.
The host supplies the repository scope and authorizes the read.

```mdx
<GitHub.Search query="is:pr is:open label:bug" sort="created" perPage={20} as="page" />
<Query value={page} yq="[.items[].html_url]" as="pullRequestUrls" />
```

`page` holds the original GitHub response, including `incomplete_results`.
The `Query` projects URLs from that page. Pass a selected URL to
`PullRequest.Reviews`, `PullRequest.Comments` or `PullRequest.Checks` to read
its evidence.

To read another page, repeat the search with an explicit `page` and the same
`perPage`, query, and ordering.

```mdx
<GitHub.Search query="is:pr is:open label:bug" sort="created" page={2} perPage={20} as="pageTwo" />
```

Set `paginate={true}` to follow GitHub's next-page links. `page` selects the
starting page and `perPage` applies to each request. The binding is an
ordered array of GitHub response objects, even when only one page is available.
GitHub's authenticated search limit is 30 requests per minute. A rate-limited
page fails the whole read. `perPage={100}` covers the accessible window in at
most ten requests. [GitHub REST search rate limits](https://docs.github.com/en/rest/search/search#rate-limit)

```mdx
<GitHub.Search query="is:pr is:open label:bug" sort="created" perPage={100} paginate={true} as="pages" />
<Query value={pages} yq="[.[].items[].html_url]" as="pullRequestUrls" />
```

## GitHub.Actions.Runs

List workflow runs in the selected GitHub repository. Every filter is optional.
This lists the runs of `ci.yml` for one exact commit, then collects the ones that
finished without succeeding:

```xmd
<GitHub.Actions.Runs workflow="ci.yml" headSha={pullRequest.headSha} as="page" />
<Query value={page} yq='[.runs[] | select(.status == "completed" and .conclusion != "success")]' as="unsuccessful" />
```

`workflow` takes a workflow's numeric ID or its filename. `branch` and `event`
narrow the listing further. `headSha` takes the full commit ID.

`page` binds `{ totalCount, runs }`. Each run has its `id`, `runAttempt`,
`headSha`, `headBranch`, `status`, `conclusion` and `url`, along with its
workflow, event and timestamps. `conclusion` is `null` until the run finishes, so
check `status` before you read it.

By default the element reads one page of 20 runs. Set `perPage` to read up to
100 per page, and repeat the element with an explicit `page` for more.
Add `paginate` to return an ordered array of pages, starting at `page` or the
first page when omitted. Omit `as` to display the page or paginated array as
JSON. GitHub makes only the first 1,000 results accessible
when you filter by `branch`, `event` or `headSha`.

The host authorizes the repository exactly as it does for `GitHub.Search`.

## GitHub.Actions.Runs.Get

Read one workflow run in the selected GitHub repository by its numeric ID:

```xmd
<GitHub.Actions.Runs.Get id={page.runs[0].id} as="run" />
```

`run` binds the same record a listing holds, for the run's latest attempt. Omit
`as` to display the run record as JSON. A
rerun keeps the `id` and increases `runAttempt`, so compare both when you need to
know whether you are looking at the same attempt. `runAttempt` and `status` are
`null` when GitHub does not report them.

Each element reads once. To follow a run to completion, read it again with
another element and check `status`.

## Project.Items

Read open issues in a GitHub project’s Ready status.

```xmd
<Project.Items url="https://github.com/orgs/acme/projects/7" query="is:issue is:open status:Ready" as="readyItems" />
```

Omit `query` for all accessible issues, pull requests and draft items. The
snapshot binds an array, which is empty if GitHub reports no matches. To include
a project field such as Status, add `fields={[123]}` using that field’s
numeric ID from `Project.Fields`.

```xmd
<Project.Items url="https://github.com/users/octocat/projects/7" query="is:issue is:open status:Ready no:assignee" watch as="availableWork" />
```

Use `watch` only in a REPL entry. It checks immediately, then polls while the
result is empty. Use `timeoutSeconds` with `watch` to set a deadline. Branch on `outcome` to
distinguish `matched` from `incomplete`. An incomplete result has a `reason`
of `timeout` or `read-error`. Stop the entry to cancel a pending watch.

Use a GitHub organization or user project URL that your credential can read.
See the [project items contract](../../../../specs/git-spec.md#52-github-project-items)
for credential requirements.

## Project.Fields

Look up the numeric ID for Status, then use it to include Status values in
items from the same project. Set `projectUrl` to a project that has a Status
field. The same project access rules apply to both reads.

```xmd
<Let as="projectUrl" value="https://github.com/orgs/acme/projects/7" />

<Project.Fields url={projectUrl} as="definitions" />

<Query value={definitions} yq='[.[] | select(.name == "Status") | .id]' as="statusIds" />

<Project.Items url={projectUrl} fields={statusIds} as="items" />
```

`definitions` contains the field names, numeric IDs, data types, and
type-specific data such as Status options. `items` contains the project items
with their Status values where set.

## IssueTracker

Selects the issue tracker its content works with.

```mdx
<IssueTracker url={props.tracker}>
…
</IssueTracker>
```

A region, like `<Repository>` above it: the issue components inside it resolve
against this tracker. A document that touches two trackers writes two regions
rather than repeating the URL on every element.

## Issue

Reads an issue, or files one.

```mdx
<Issue url={finding.issueUrl} as="found" />

<Issue title="Retry the publish step">
What failed, and what to try.
</Issue>
```

The self-closing form with `url` reads an existing issue and binds it. The
paired form with `title` files a new one, with the content as the body — which
is how a document that finds something wrong can record it where the next person
will look.

Write the filing inside an `<IssueTracker>` to say where it goes. In a REPL entry
you may leave that out: the issue goes to the GitHub repository of the checkout
the entry is working in. `xmd run` and workflows always need the tracker.
