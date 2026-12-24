
# Specifications

A specification describes the expected behavior of its surface completely
enough to reimplement it in another language from the spec and its linked
specs alone. Code is not authoritative: when code and a spec disagree, the
spec is the contract, and changing the contract is a decision, not an edit.

A spec passes if a competent engineer or fresh agent session unfamiliar with
the codebase can understand the behavior, reimplement it, and confirm that
conformance follows from the text - without reading the implementation.

## Changing a specification

- A behavior change ships as one pull request: mechanics, tests, and the
  spec together, described in the present tense. A behavior change without
  its spec change is incomplete.
- A contract change — anything that alters what an implementation must do —
  is a decision first: recorded with its trade-offs before the text moves.
- A spec-only edit (clarification, restructure, condensation) must preserve
  every normative statement. A fresh reviewer with no authorship context
  diffs the original against the revision, and the edit lands only when
  review converges: every cut accounted for, every addition labeled as new
  policy, and strengthened wording treated as drift equal to weakened
  wording.
- Verify spec-against-code drift deliberately, not incidentally. Found drift
  is either a code bug to fix or a decision to record — never a quiet spec
  edit.
- If a workaround cluster grows around a contract, file the missing
  primitive instead of building the cluster.
- Use only concepts and words this corpus defines. Introducing a new term
  requires asking the maintainer for permission first; define it where it
  belongs before using it, and align existing text retroactively.
- History and rationale live in decision records; a rationale stays in a
  spec only where the behavior's exact meaning depends on it. A
  point-in-time observation (a measurement, a byte count, a timing) belongs
  in a tool's output, never in a contract.

## Where behavior lives

- How the system is meant to work, shared invariants, resource lifetimes:
  architecture.md.
- Authored syntax, observable behavior, conformance: executable-mdx-spec.md.
  Feature specifications refine their own surfaces and interfaces.
- Repositories, Git operations, pull requests, GitHub reads and issues:
  [git-spec.md](git-spec.md). REPL behavior
  and shared composition contracts: [REPL specification](repl-spec.md).
  Agent conversations:
  acp-client-spec.md; native handoff: native-agent-session-launch-spec.md.
- Formatter command and source preservation: [formatter-spec.md](formatter-spec.md).
- Each rule has exactly one home; other documents link to it. When two
  documents disagree, the owning home wins - fix the stale copy in the same
  change.

### Ownership of named acceptance scenarios

When a specification area adopts an owning test spec, each named, accepted
scenario owns only the outcome it specifies. An accepted placeholder can
establish that expectation while its steps await implementation. A passing
test establishes only what its assertions check.

Adopt this convention one outcome at a time. When adding or extending the
area’s owning test spec in a feature PR, correct broader prose that conflicts
with the accepted outcome. In that same PR, replace clauses that repeat the
outcome with a relative link to the scenario’s section. Existing contracts
remain authoritative wherever a named, accepted scenario has yet to cover
them. Keep shared contracts in their owning sections.

Adoption starts with the REPL specifications. In the
[Sidekick test spec](sidekick.test.md), the
[focused resize scenario](sidekick.test.md#focused-message-across-resize)
owns continued editing across a resize. The [REPL spec](repl-spec.md) owns
which location members a resize preserves.

See the [scenario authoring guide](../.agents/executable-style.md#writing-gherkin-scenarios)
when describing a behavior with Given, When and Then.
