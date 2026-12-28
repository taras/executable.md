# The standalone executable runs the carried adapters itself

Date: 2026-12-27

Approved for issue [#1834](https://github.com/taras/executable.md/issues/1834).

## Context

A carried adapter was a JavaScript file that npm installed and `node` ran. The
standalone Bun `xmd` therefore needed both, although it carries its own runtime.
The launch vector was also what a saved session recorded, and ACPX continues a
record in place only when the two agree.

Two lines of Claude's adapter assume that the running program runs scripts by
path: its startup hook, and the SDK's choice of `bun` for a JavaScript `claude`.
Every named Claude session's key is derived from the digest of the adapter's
archive.

## Decision

The standalone build compiles both adapters from their verified archives. The
executable starts itself with an internal first argument, the provider and the
archive's digest, and that process is the adapter. The live vector and the
recorded one are separate, so records and keys do not change.

Claude's two lines are replaced in the compiled copy alone. The digest names the
archive the code came from, and `scripts/lib/carried-adapters.ts` records what
differs from it. The two packages Claude's adapter imports are tracked as the
registry published them, at the versions upstream's lock pins. Only the build reads
them.

Every other host, and diagnosis on every host, installs with npm and runs `node` as
before. The [ACP client specification](../acp-client-spec.md#adapter-snapshots) and
the [release process specification](../release-process-spec.md#the-carried-adapters-in-the-executable)
own the rules.

## Trade-offs

- A digest alone no longer says that two hosts run the same bytes. Changing the
  preparation recipe instead would keep code and archive equal, and give every named
  Claude session a new key at upgrade.
- Recording the new vector would put the executable's path in every session.
- `BUN_BE_BUN` would make the executable act as Bun, and every program the adapter
  starts would inherit it.
- An archive with a new digest stops the build until its changes are recorded again.
- An executable replaced while it runs refuses the earlier build's digest when the new
  one carries another adapter.
- Starting an adapter loads the whole executable, which is slower than `node`. Claude's
  hook pays that once more for each session start.
- The repository tracks 1.3 MB of package archives. Carrying their contents in the
  prepared Claude module would have added them to every published distribution.
