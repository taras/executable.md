import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { scoped, spawn, suspend, withResolvers } from "effection";
import type { Operation } from "effection";

import type { Json } from "../src/json.ts";
import { livePage } from "../src/live-page.ts";
import { FormOpener } from "../src/opener.ts";
import { FormResponder, submitForm } from "../src/responder.ts";
import { PAGE_HTML, pageInput, portRefuses } from "./server-support.ts";

function silentOpener(): Operation<void> {
  return FormOpener.around({
    // deno-lint-ignore require-yield
    *open() {},
  });
}

function portOf(url: string): number {
  return Number(new URL(url).port);
}

describe("livePage: the assembled scope", () => {
  /**
   * Holds the opener open until the answer arrives, so "the scope halted it"
   * is something the test observes rather than assumes.
   */
  it("halts an active opener and releases its listener before returning", function* () {
    const serving = withResolvers<string>();
    const openerCleaned = withResolvers<void>();
    let cleanedBeforeReturn = false;

    const answer = yield* scoped(function* (): Operation<Json> {
      yield* FormOpener.around({
        *open([url]) {
          try {
            serving.resolve(url);
            // Still running when the answer arrives, so returning has to halt it.
            yield* suspend();
          } finally {
            openerCleaned.resolve();
            cleanedBeforeReturn = true;
          }
        },
      });
      yield* FormResponder.around({
        *respond([url]) {
          yield* submitForm(url, { decision: "approve" });
        },
      });

      return yield* livePage(pageInput());
    });

    const url = yield* serving.operation;

    expect(answer).toEqual({ decision: "approve" });
    // The opener's cleanup ran as part of returning, not afterwards.
    expect(cleanedBeforeReturn).toBe(true);
    yield* openerCleaned.operation;
    expect(yield* portRefuses(portOf(url))).toBe(true);
  });

  /**
   * A responder that throws is the page interaction failing. The failure must
   * reach the caller only after everything the page started has been
   * dismantled — a failure that outran its own teardown would leave a port
   * bound behind it.
   */
  it("dismantles opener, responder, and listener before the failure propagates", function* () {
    const serving = withResolvers<string>();
    const openerCleaned = withResolvers<void>();
    const responderCleaned = withResolvers<void>();
    let openerCleanedFirst = false;
    let responderCleanedFirst = false;
    let raised = "";

    yield* scoped(function* () {
      yield* FormOpener.around({
        *open([url]) {
          try {
            serving.resolve(url);
            yield* suspend();
          } finally {
            openerCleaned.resolve();
            openerCleanedFirst = true;
          }
        },
      });
      yield* FormResponder.around({
        // deno-lint-ignore require-yield
        *respond() {
          try {
            throw new Error("the responder failed");
          } finally {
            responderCleaned.resolve();
            responderCleanedFirst = true;
          }
        },
      });

      try {
        yield* livePage(pageInput());
      } catch (error) {
        raised = error instanceof Error ? error.message : String(error);
      }
    });

    const url = yield* serving.operation;

    expect(raised).toContain("the responder failed");
    expect({ openerCleanedFirst, responderCleanedFirst }).toEqual({
      openerCleanedFirst: true,
      responderCleanedFirst: true,
    });
    yield* openerCleaned.operation;
    yield* responderCleaned.operation;
    expect(yield* portRefuses(portOf(url))).toBe(true);
  });

  /**
   * Interruption, not completion. Both halves are synchronized on separately:
   * waiting only for the opener would leave whether the responder had started
   * at the mercy of the scheduler, and a halt that happened to land first
   * would prove nothing about responder teardown.
   */
  it("releases everything when the owning task is halted mid-wait", function* () {
    const serving = withResolvers<string>();
    const responderActive = withResolvers<void>();
    const openerCleaned = withResolvers<void>();
    const responderCleaned = withResolvers<void>();

    const owner = yield* spawn(function* () {
      yield* FormOpener.around({
        *open([url]) {
          try {
            serving.resolve(url);
            yield* suspend();
          } finally {
            openerCleaned.resolve();
          }
        },
      });
      yield* FormResponder.around({
        *respond() {
          try {
            responderActive.resolve();
            yield* suspend();
          } finally {
            responderCleaned.resolve();
          }
        },
      });

      yield* livePage(pageInput());
    });

    const url = yield* serving.operation;
    yield* responderActive.operation;
    expect(yield* portRefuses(portOf(url))).toBe(false);

    yield* owner.halt();

    yield* openerCleaned.operation;
    yield* responderCleaned.operation;
    expect(yield* portRefuses(portOf(url))).toBe(true);
  });

  it("validates asset keys before opening a port or invoking opener or responder", function* () {
    let opened = 0;
    let responded = 0;

    yield* scoped(function* () {
      yield* FormOpener.around({
        // deno-lint-ignore require-yield
        *open() {
          opened += 1;
        },
      });
      yield* FormResponder.around({
        // deno-lint-ignore require-yield
        *respond() {
          responded += 1;
        },
      });

      let failed = false;
      try {
        yield* livePage({
          html: PAGE_HTML,
          assets: {
            "../escape.js": { body: "", contentType: "text/javascript" },
          },
        });
      } catch {
        failed = true;
      }
      expect(failed).toBe(true);
    });

    expect({ opened, responded }).toEqual({ opened: 0, responded: 0 });
  });

  it("rejects invalid submissions and resolves on the first valid one", function* () {
    let refusedStatus = 0;

    const answer = yield* scoped(function* (): Operation<Json> {
      yield* silentOpener();
      yield* FormResponder.around({
        *respond([url]) {
          refusedStatus = (yield* submitForm(url, { decision: "maybe" })).status;
          yield* submitForm(url, { decision: "reject", note: "retry" });
        },
      });

      return yield* livePage(pageInput());
    });

    expect(refusedStatus).toBe(422);
    expect(answer).toEqual({ decision: "reject", note: "retry" });
  });
});
