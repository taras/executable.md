import { Ok } from "effection";
import type { Operation, Result } from "effection";
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { formatSource } from "@executablemd/core";
import { useReplPage } from "./support/repl-page.ts";
import type { ReplPage } from "./support/repl-page.ts";
import { mountedReading } from "./support/mounted-repl.ts";
import {
  draftOpen,
  draftShows,
  intoComposer,
  sidekickIdle,
  typed,
} from "./support/screen-journeys.ts";
import { createRepositoryRoot, runPhase } from "./fixtures/repl/issue-883/host.ts";
import { useHarness } from "./fixtures/repl/issue-883/sidekick-harness.ts";
import { admitting, submitForSidekick, take } from "../src/repl/sidekick/admission.ts";
import type { AdmittingSession } from "../src/repl/sidekick/admission.ts";
import { AdmissionRefused, resolved } from "../src/repl/sidekick/gate.ts";
import type { DraftFacts } from "../src/repl/sidekick/gate.ts";
import type { ControlJournal } from "../src/repl/sidekick/controls.ts";
import type { ReplSubmission } from "../src/repl/session.ts";

const SIZE = { columns: 200, rows: 52 };
const UNFORMATTED = "<If condition={true}>\n<Output>\ncorrected marker\n</Output>\n</If>";
const FORMATTED = "<If condition={true}>\n  <Output>\n    corrected marker\n  </Output>\n</If>";

/** A reply that fills the draft with exactly this source, then does what follows. */
function filling(source: string, after = ""): string {
  return [
    '<Let as="code" select="code">',
    "`````xmd",
    source,
    "`````",
    "</Let>",
    "<REPL.EntryInput>{code}</REPL.EntryInput>",
    after,
    "",
  ].join("\n");
}

function* ask(page: ReplPage, text: string): Operation<void> {
  yield* intoComposer(page);
  yield* page.type(text);
  yield* page.key("Enter");
}

function facts(draft: string, changed: Partial<DraftFacts> = {}): DraftFacts {
  return { live: true, revisions: { draft: 1, message: 0 }, takenOver: false, draft, ...changed };
}

const SLOT = { entry: "entry-1", ordinal: 0 };

describe("Sidekick Submit formats the source it reserves", () => {
  it("refuses incomplete source, then admits its corrected replacement formatted", function* () {
    const page = yield* useReplPage({ size: SIZE });
    const { fake } = page.repl;
    fake.script({
      reply: filling(
        "<Agent>\n<Session>\nfirst witness",
        filling("<Agent>\n<Session>\nsecond witness", "<REPL.Submit />"),
      ),
    });
    fake.script({ reply: "<Output>Refusal read.</Output>" });
    yield* ask(page, "Draft it.");
    const refused = yield* page.until(
      "the refusal carried back",
      (one) => one.shows("Refusal read.") && sidekickIdle(one),
    );

    expect(draftOpen(refused)).toBe(true);
    expect(draftShows(refused, "second witness")).toBe(true);
    expect(refused.shows("first witness")).toBe(false);
    expect(refused.rows.some((row) => /│ <Session>/.test(row))).toBe(true);
    const carried = fake.prompts.at(-1) ?? "";
    expect(carried).toContain("## REPL.Submit");
    expect(carried).toContain("Incomplete XMD element <Session> at 2:1");
    const before = yield* mountedReading(page.repl);
    expect(before.model.entries).toEqual([]);
    expect(before.chat.some((one) => one.kind === "control" && one.submit !== undefined)).toBe(
      false,
    );

    fake.script({ reply: filling(UNFORMATTED, "<REPL.Submit />") });
    fake.script({ reply: "<Output>Admission read.</Output>" });
    yield* ask(page, "Correct it.");
    const settled = yield* page.until(
      "the admitted correction",
      (one) => one.shows("Admission read.") && sidekickIdle(one),
    );
    expect(draftOpen(settled)).toBe(false);

    expect(formatSource(UNFORMATTED)).toEqual(Ok(FORMATTED));
    const after = yield* mountedReading(page.repl);
    expect(after.model.entries.map((entry) => entry.source)).toEqual([FORMATTED]);
    expect(
      after.chat.flatMap((one) =>
        one.kind === "control" && one.submit !== undefined ? [one.submit.source] : [],
      ),
    ).toEqual([FORMATTED]);
  });

  it("leaves a draft a person has taken over exactly as they left it", function* () {
    const page = yield* useReplPage({ size: SIZE });
    const { fake } = page.repl;
    fake.script({ reply: filling(UNFORMATTED) });
    fake.script({ reply: "<Output>Fill read.</Output>" });
    yield* ask(page, "Draft it.");
    yield* page.until("the fill", (one) => one.shows("Fill read.") && sidekickIdle(one));

    fake.script({ reply: "<REPL.Submit />", held: true });
    fake.script({ reply: "<Output>Takeover read.</Output>" });
    yield* ask(page, "Run it.");
    yield* fake.holdingTurns(1);
    yield* page.key("Ctrl+G");
    yield* page.type("5");
    yield* page.until("the editor", (one) => one.focuses("New round draft"));
    yield* typed(page, " human");
    fake.releaseTurn();
    const shown = yield* page.until(
      "the takeover refusal",
      (one) => one.shows("Takeover read.") && sidekickIdle(one),
    );
    expect(fake.prompts.at(-1)).toContain("edited by hand");
    expect(shown.rows.some((row) => /│ <Output>/.test(row))).toBe(true);
    expect(shown.rows.some((row) => /│ <\/If> human/.test(row))).toBe(true);
    expect((yield* mountedReading(page.repl)).model.entries).toEqual([]);
  });
});

describe("the reservation boundary", () => {
  it("formats only a Sidekick candidate, and only once every gate has allowed it", function* () {
    const sidekick = take("sidekick", facts(UNFORMATTED), SLOT, admitting());
    expect(sidekick.ok && sidekick.value.source).toBe(FORMATTED);
    for (const by of ["person", "direct"] as const) {
      const exact = take(by, facts(UNFORMATTED), SLOT, admitting());
      expect(exact.ok && exact.value.source).toBe(UNFORMATTED);
      const malformed = take(by, facts("<Agent>\n"), SLOT, admitting());
      expect(malformed.ok && malformed.value.source).toBe("<Agent>\n");
    }

    const slot = admitting();
    const malformed = take("sidekick", facts("<Agent>\n"), SLOT, slot);
    expect(malformed.ok ? "" : malformed.error.message).toContain("Incomplete XMD element <Agent>");
    expect(slot.held).toBeUndefined();

    const held = admitting();
    take("person", facts(UNFORMATTED), SLOT, held);
    const testing = { ...admitting(), testing: true };
    for (const [changed, at] of [
      [{ takenOver: true }, admitting()],
      [{ live: false }, admitting()],
      [{}, held],
      [{}, testing],
    ] satisfies [Partial<DraftFacts>, ReturnType<typeof admitting>][]) {
      const refused = take("sidekick", facts("<Agent>\n", changed), SLOT, at);
      expect(refused.ok).toBe(false);
      expect(refused.ok ? "" : refused.error.message).not.toContain("Incomplete");
    }
  });

  it("keeps literal code and meaningful whitespace as core does", function* () {
    for (const source of [
      "Already flat.\n",
      '<File path="a.txt">\n```text\nkeep\n    this\n\n\ttab\n```\n</File>\n',
      '<Let as="x" value={`a\n b`} />\r\n',
      "---\ntitle: x\n---\n<If condition={true}>\n<Output>\n\n  two\n</Output>\n</If>\n",
    ]) {
      const core = formatSource(source);
      if (!core.ok) {
        throw core.error;
      }
      const taken = take("sidekick", facts(source), SLOT, admitting());
      expect(taken.ok && taken.value.source).toBe(core.value);
    }
  });

  it("binds the formatted bytes while the draft stays as written, and refuses a stale start", function* () {
    const held = yield* useHarness();
    let current = facts(UNFORMATTED);
    const intents: string[] = [];
    const outcomes: Result<unknown>[] = [];
    const journal: ControlJournal = {
      *began(_occurrence, reserved): Operation<number> {
        intents.push(reserved?.source ?? "");
        return 0;
      },
      *settled(_order, outcome): Operation<void> {
        outcomes.push(outcome);
      },
      *failed(): Operation<void> {},
    };
    const asked: string[] = [];
    const session: AdmittingSession = {
      entries: () => Ok([]),
      admits: () => Ok(undefined),
      *submit(source, starting): Operation<Result<ReplSubmission>> {
        asked.push(source);
        const unedited = starting?.() ?? Ok(undefined);
        expect(unedited.ok).toBe(true);
        current = facts(`${UNFORMATTED} human`, {
          revisions: { draft: 2, message: 0 },
          takenOver: true,
        });
        const stale = starting?.() ?? Ok(undefined);
        if (stale.ok) {
          throw new Error("an edited draft must refuse the prepared submission");
        }
        return stale;
      },
    };
    const answer = yield* submitForSidekick(
      { conversation: "c", response: "response:1" },
      {
        session,
        facts: () => current,
        held: held.admitting,
        journal,
        writer: held.execution.stream,
        woke: () => {},
      },
    );
    expect(answer.ok ? "" : answer.error.message).toContain("the draft changed");
    expect([intents, asked]).toEqual([[FORMATTED], [FORMATTED]]);
    expect(current.draft).toBe(`${UNFORMATTED} human`);
    expect(outcomes.map((one) => one.ok)).toEqual([false]);
  });

  it("reopens a formatted reservation after the process that took it is gone", function* () {
    for (const [stop, finding, admittedEntries, sources] of [
      ["reserve", "absent", [], []],
      ["admit", "admitted", ["entry-1"], [FORMATTED]],
    ] satisfies ["reserve" | "admit", string, string[], string[]][]) {
      const root = yield* createRepositoryRoot();
      yield* runPhase("seed-chat", root, "chat");
      const stopped = yield* runPhase(stop, root, "chat", UNFORMATTED);
      expect(stopped.stopped).toBe(stop);
      const reopened = yield* runPhase("reconcile", root, "chat");
      expect(reopened).toMatchObject({
        reconciled: true,
        finding,
        source: FORMATTED,
        sources,
        appendedByOpening: 0,
        entriesAfter: admittedEntries,
        again: "resolved",
      });
      yield* root.discard();
    }
  });

  it("recovers a reservation by the bytes it holds, formatted or not", function* () {
    const measured = { bytes: 1, sha256: "a" };
    const reserved = { ordinal: 0, entry: "entry-1", retained: { records: 1, ...measured } };
    for (const source of [UNFORMATTED, FORMATTED]) {
      const history = { entries: [{ key: "entry-1", source }], records: 1, measured };
      expect(resolved({ ...reserved, source }, history)).toEqual(
        Ok({ kind: "admitted", entry: "entry-1" }),
      );
      const other = source === FORMATTED ? UNFORMATTED : FORMATTED;
      const disagreeing = resolved({ ...reserved, source: other }, history);
      expect(!disagreeing.ok && disagreeing.error instanceof AdmissionRefused).toBe(true);
    }
  });
});
