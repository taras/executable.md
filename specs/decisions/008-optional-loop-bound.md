# An authored loop may omit its bound

Date: 2026-12-30

Approved through issue [#2013](https://github.com/taras/executable.md/issues/2013).

## Context

`<Loop>` required `max`, so a document that waits for messages until it is
stopped had to invent a number of messages. The same rule also held generated
source to a stated bound, because ordinary validation and generated admission
read one shared check.

## Decision

`max` is optional in an authored document. Without it the body repeats until the
nearest `<Break>`, a failure that leaves the loop, or cancellation. A `max` that
is written is checked as before, including one an expression computes: an
expression that produces `undefined` is an invalid bound, not an omitted one.

Generated source still states a bound. Admission of a generated fragment or a
generated root refuses a `<Loop>` without `max` as a structural mistake, before
any effect. The rule belongs to admission rather than to the shared check, so
the two can differ without a second meaning of `<Loop>`.

A loop with no bound also differs from a bounded one in three ways that keep a
long run healthy:

- It hands the event loop a turn regularly between iterations, so cancellation
  arrives even when its body never waits.
- It stops once a checked command failure has already failed the run. Component
  middleware can answer that failure instead of throwing it, and no later work
  starts either way, so the loop would otherwise repeat a body that no longer
  runs.
- It releases the segments an iteration rendered as empty text. Text that has
  content is kept.

The [language specification](../executable-mdx-spec.md#loop-repetition-directive)
owns the rule.

## Trade-offs

- A document can now run forever by mistake. A missing `<Break>` is not an
  error, because waiting until stopped is the purpose.
- A program that a person approves and then runs, such as a Plan or a Round's
  entry, is an ordinary document and may omit `max`. Only source evaluated
  through generated admission is held to a bound.
- Bounded loops run as they did. A very large `max` over a body that never waits
  still delays cancellation, and keeps its empty text until it finishes.
- Rendered text is held until the region that contains the loop finishes,
  including text a component then discards. The journal also grows by at least
  one entry per iteration.
