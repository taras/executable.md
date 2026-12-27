# Glob reads only directories an include can reach

Date: 2026-12-27

Approved through issue [#1924](https://github.com/taras/executable.md/issues/1924).

## Context

`<Glob>` walked everything beneath the working directory and tested each file it
found, so a search for one known path read every directory in the checkout. Only
an exclusion ending in `/**` could keep the walk out of a subtree.

## Decision

The host filesystem walk skips a directory when every `include` rules it out. An
include rules out whatever lies outside the literal directories it begins with,
and one with no wildcard rules out everything except the way to the path it
names. The literal directories are read from the compiled expression rather than
from the pattern's text, because the two can disagree: `docs/[{],x` compiles to
an alternation that also matches outside `docs`.

`<Glob>` keeps the walker and the matcher it had. The [language
specification](../executable-mdx-spec.md#which-directories-are-read) owns the
rule.

## Trade-offs

- An unreadable directory that no include reaches no longer fails the search.
  The search therefore stops reporting a problem it did not need to notice.
- Pruning stops at the first segment that is not literal. `docs/a*/x.md` walks
  all of `docs`, although no path through `docs/b` can match.
- One broad include makes the whole search broad.
- The rule belongs to the shared `API.Fs` walk, so test discovery, which uses
  the same operation, skips the same directories. The Workspace provider walks a
  logical filesystem with its own traversal and is unchanged.
