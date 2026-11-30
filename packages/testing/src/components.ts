/**
 * Component registration (specs/testing-spec.md).
 *
 * `<Testing>`, the value assertions and `<AssertThrows>` are registered as
 * ordinary non-reserved defaults, so a repository component of any of those
 * names replaces it.
 *
 * `<Test>` is not among them. That construct is core's, because core owns what
 * an invocation of it means for the run — a checked command failure inside one
 * is that test's outcome rather than the document's — and what this package
 * installs is what a test *does* (#441).
 *
 * Installing also decorates the core Execution Api so explicit `<Testing>`
 * boundaries affect the execution outcome even when root testing is inactive,
 * and adds the activation guard canonical core consults before every `<Test>`
 * invocation — so what a test may do and whether it may run at all are both
 * this package's answers, given at core's boundary rather than behind the
 * behavior chain. A refusal from that guard never reaches the failure handler
 * below: core withholds it, because a test that never ran has no outcome to
 * contain.
 *
 * Registration is distinct from activation, and this is registration alone:
 * installing the components leaves `testing` false, so `<Test>` skips and
 * assertions stay usable. Complete activation is `useTesting()`'s at the root
 * and `<Testing>`'s for a subtree, and answering the public boolean `true`
 * without one is a configuration failure rather than a way in (`activation.ts`).
 *
 * Installs are scope-local — call this inside a bounded scope (one CLI
 * command element, one `scoped()` block).
 */

import { Err } from "effection";
import type { Operation } from "effection";
import {
  Component,
  contributeDocumentation,
  documented,
  packageDocumentation,
  registerComponents,
  Execution,
  TestActivation,
  TestBehavior,
} from "@executablemd/core";
import type {
  ComponentFailure,
  ComponentRegistration,
  DocumentationContribution,
  DocumentationReader,
  DocumentExecution,
} from "@executablemd/core";
import { boundary, record, Test, testing, TestFailureError } from "./test-api.ts";
import { requireCompleteTestingActivation } from "./activation.ts";
import type { BoundaryOutcome, TestResult } from "./test-api.ts";
import { readCompletedRun } from "./journal.ts";
import {
  ASSERTION_BINDING,
  ASSERTION_PROPS,
  ASSERTIONS,
  assertionComponent,
  assertionContext,
  assertionDescription,
  assertionForms,
  capturesFor,
} from "./assertions.ts";
import { AssertThrows, ASSERT_THROWS_PROPS, createTestHandlers } from "./handlers.ts";
import { Testing, TESTING_PROPS } from "./testing-component.ts";
import { HARNESS_REGISTRATIONS, TESTING_ORIGIN } from "./execution-harness.ts";
import {
  absorbTestFailure,
  RaisedSegmentError,
  failureReport,
  flushStaged,
  formatLocation,
  Staging,
  testBehavior,
} from "./test-component.ts";
import type { TestHandlers } from "./handlers.ts";

const TEST_TIMEOUT_MS = 20_000;

/**
 * Everything this package makes resolvable, as plain declarations.
 *
 * Registration and activation are separate concerns, and this is registration
 * alone: reading the list installs no handler, no execution middleware and no
 * activation guard, so `xmd syntax` can describe the testing half of the `run`
 * profile without a testing session existing. `installHandlers()` below
 * registers exactly this list and arranges the operational half separately.
 *
 * `<Test>` is deliberately absent: that construct is core's, and what this
 * package installs is what a test *does* (#441).
 */
/**
 * This package's long-form documentation, and the components it must cover.
 *
 * The set is derived from `TESTING_REGISTRATIONS` below, so adding a component
 * to that array demands a section for it rather than quietly shipping one
 * without.
 */
export function* testingDocumentation(
  read?: DocumentationReader,
): Operation<DocumentationContribution> {
  return yield* packageDocumentation(
    new URL("./components.md", import.meta.url),
    { owner: TESTING_ORIGIN, asset: "packages/testing/src/components.md" },
    TESTING_REGISTRATIONS.map((registration) => registration.name),
    read,
  );
}

/**
 * This package's vocabulary, as declarations and nothing else.
 *
 * Registrations and the documentation that describes them, installed together
 * so a scope that has one has the other. `xmd syntax` enters exactly this and
 * stops: describing an environment installs no behavior chain, no activation
 * guard and no execution middleware.
 */
export function* useTestingComponents(): Operation<void> {
  yield* registerComponents(TESTING_REGISTRATIONS);
  yield* contributeDocumentation(testingDocumentation);
}

export const TESTING_REGISTRATIONS: readonly ComponentRegistration[] = [
  // Non-reserved defaults: a repository component of any of these names is
  // chosen ahead of them, as it would be ahead of any other package's.
  {
    name: "Testing",
    origin: TESTING_ORIGIN,
    fn: Testing,
    props: TESTING_PROPS,
    ...documented({
      description:
        "Turn on testing for its content. `<Testing>…</Testing>` runs the `<Test>` " +
        "elements inside and reports them; a failing test fails the document, and so " +
        "does finding no tests at all.",
      as: null,
      context: "The Markdown expanded in testing mode.",
    }),
  },
  {
    name: "AssertThrows",
    origin: TESTING_ORIGIN,
    fn: AssertThrows,
    props: ASSERT_THROWS_PROPS,
    captures: ["message"],
    ...documented({
      description:
        "Assert that its content fails. " +
        "`<AssertThrows message={/not found/}>…</AssertThrows>` passes only if the " +
        "content fails with a matching message. `message` is required and takes a " +
        "string or a regular expression.",
      as:
        "Optional. The complete caught error segment, bound by reference — its `message`, " +
        "`source` and structured `cause` as they were raised, not a description of them.",
      context: "The Markdown expected to fail.",
    }),
  },
  ...["Given", "When", "Then"].map((name) => ({
    name,
    origin: TESTING_ORIGIN,
    props: {
      type: "object",
      properties: { description: { type: "string" } },
      required: ["description"],
      additionalProperties: false,
    },
    *fn(): Operation<never> {
      throw new Error(`<${name}> belongs directly inside <Scenario>.`);
    },
    ...documented({
      description: `Declare a scenario step with <${name} description="…">. Put its executable implementation inside.`,
      as: null,
      context: "The XMD implementation of this step.",
    }),
  })),
  // The nested-execution harness. Registered like everything else here, and
  // authoritative like nothing else here: each invocation asks canonical
  // `<Test>` for the harness, so registering the name grants none of it and
  // a repository component of the same name receives ordinary semantics.
  ...HARNESS_REGISTRATIONS.map((registration) => ({ ...registration })),
  // The table stays data: it names the comparison and the props each kind
  // takes, and the registration is built from it rather than beside it.
  ...[...ASSERTIONS.values()].map((assertion) => ({
    name: assertion.name,
    origin: TESTING_ORIGIN,
    fn: assertionComponent(assertion),
    props: ASSERTION_PROPS,
    captures: capturesFor(assertion.kind),
    forms: assertionForms(assertion.kind),
    ...documented({
      description: assertionDescription(assertion),
      as: ASSERTION_BINDING,
      context: assertionContext(assertion.kind),
    }),
  })),
];

export function* installTestingComponents(options?: { verbose?: boolean }): Operation<void> {
  yield* installHandlers(createTestHandlers({ timeoutMs: TEST_TIMEOUT_MS }), options);
}

/**
 * Install a specific handler set. Internal seam: tests inject handlers built
 * with a short timeout; the public path always defaults to 20 seconds, and a
 * `timeout=` on the element declares that one test's own bound.
 */
export function* installHandlers(
  handlers: TestHandlers,
  options?: { verbose?: boolean },
): Operation<void> {
  if (options?.verbose) {
    yield* Test.around({ verbose: () => true });
  }
  // Scope-local, so two sessions never share staged work.
  yield* Staging.set({ staged: [] });
  // A teardown failure arrives after `<Test>` has returned — the invocation
  // boundary is outside the component — so it is folded into that test's staged
  // result here, before the result is journaled.
  yield* Component.around({
    *handleFailure([failure], next) {
      if (failure.name !== "Test") {
        return yield* next(failure);
      }
      // A nested <Test> fails by the ENCLOSING test's interceptor throwing, so
      // its invocation failing is how that test fails — not an outcome of its
      // own. Left to the enclosing test, which is already recording it.
      if (carriesRaisedSegment(failure.error)) {
        return yield* next(failure);
      }
      const location = formatLocation(failure);
      const result = yield* absorbTestFailure(location, failure.error);
      // Returned, not raised. A raise settles under the ambient error mode, which
      // would let a documentation error mode turn one test's teardown failure into
      // the whole document's — and a test failure fails only that test. The
      // engine puts what this returns straight into the output.
      return {
        type: "error",
        message: failureReport(result, { detail: true }).trim(),
        source: "Test",
      };
    },
  });
  // Whether a canonical `<Test>` may run, answered where core asks it: before
  // the harness exists and before the behavior chain is dispatched, so no
  // handler composed around what a test *does* can answer it instead. The
  // policy read here is the public boolean, which leaves an inactive test
  // invisible; what it cannot say is that anything owns the result, so an
  // active one proves its complete activation before core goes any further.
  yield* TestActivation.around({
    *require([request], next) {
      if (yield* testing) {
        yield* requireCompleteTestingActivation();
      }
      yield* next(request);
    },
  });
  // What core's `<Test>` does. The operation names no component and carries no
  // function outward: which element is a test stays core's decision, and a
  // repository `Test` selected ahead of core's default never reaches this.
  const behavior = testBehavior(handlers.timeoutMs);
  yield* TestBehavior.around({
    *test([props]) {
      return yield* behavior(props);
    },
  });

  yield* useTestingComponents();
  yield* Execution.around({
    *execute([request], next) {
      // Fresh boundary collection per execution: outcomes reported by
      // explicit <Testing> elements in THIS run decide this run's Result.
      const boundaries: BoundaryOutcome[] = [];
      yield* Test.around({
        *boundary([outcome], nextBoundary) {
          boundaries.push(outcome);
          yield* nextBoundary(outcome);
        },
      });
      // Confirmed full replay: durableRun returns the stored root result
      // without re-expanding, so nothing would re-record. Restore the
      // journaled testing records into the current collectors — through
      // the same record/boundary operations live expansion uses, so every
      // session collector and observer sees them in discovery order. A
      // live or partial journal (no root Close) hydrates nothing;
      // re-expansion records each result exactly once via its durable
      // operation.
      const replayed = yield* readCompletedRun(request.options.stream);
      if (replayed) {
        for (const result of replayed.results) {
          yield* record(result);
        }
        for (const outcome of replayed.boundaries) {
          yield* boundary(outcome);
        }
      }
      request.addCompletionFailure(() => {
        const failed = boundaries.filter((b) => b.failed > 0);
        if (failed.length > 0) {
          return new TestFailureError(
            `${failed.reduce((n, b) => n + b.failed, 0)} test(s) failed in <Testing>`,
          );
        }
        if (boundaries.some((b) => b.tests === 0)) {
          return new TestFailureError("a <Testing> boundary discovered no tests");
        }
        return undefined;
      });
      yield* next(request);
    },
  });
}

/** Whether a failure is, or wraps, a printed error an enclosing test intercepted. */
function carriesRaisedSegment(error: unknown, seen = new Set<unknown>()): boolean {
  if (error instanceof RaisedSegmentError) {
    return true;
  }
  if (typeof error !== "object" || error === null || seen.has(error)) {
    return false;
  }
  seen.add(error);
  if (error instanceof AggregateError && error.errors.some((e) => carriesRaisedSegment(e, seen))) {
    return true;
  }
  return error instanceof Error && error.cause !== undefined
    ? carriesRaisedSegment(error.cause, seen)
    : false;
}
