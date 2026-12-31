# Decision records

Keep small, dated decision records here, one decision per `NNN-slug.md` file.
Each record states its date, context, the accepted decision and links to the
owning document sections. Link the record from the approving issue or pull
request and from the owning specification.

Record maintainer obsolescence declarations and contract-change trade-offs
before changing the contract text. An obsolescence declaration identifies what
the maintainer declared obsolete; a contract-change record explains the choice
and its trade-offs.

Current rules stay in their owning documents. Records explain decisions; they
do not govern behavior.

## Records

- [001 — Build/install isolation](001-build-install-isolation.md)
- [002 — Composability scope](002-composability-scope.md)
- [003 — Frozen lockfile](003-frozen-lockfile.md)
- [004 — Host-installed Codex CLI](004-host-installed-codex-cli.md)
- [005 — Sessions continue on the current executable](005-current-executable-session-continuation.md)
- [006 — Structural indentation is not content](006-structural-indentation.md)
- [007 — Glob reads only directories an include can reach](007-glob-prefix-pruning.md)
- [008 — An authored loop may omit its bound](008-optional-loop-bound.md)
- [009 — Sidekick's conversation is one running document](009-sidekick-conversation-loop.md)
- [010 — Sidekick's loop is a file the person selects](010-sidekick-loop-file.md)
- [011 — Stop Sidekick ends an exchange; Start Sidekick takes the next message](011-sidekick-stop-start.md)
