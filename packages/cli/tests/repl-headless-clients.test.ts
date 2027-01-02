import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { ensure, race, scoped, sleep, spawn, suspend, useScope, withResolvers } from "effection";
import type { Operation } from "effection";
import { XmdResponse, XMD_RESPONSE, xmdPromptEvent } from "@executablemd/acp";
import { hostQuestion } from "./support/host-question.ts";
import { useHeadlessFixture, promptChild } from "./support/headless-repl.ts";
import { requestAttachment } from "../src/sidekick-acp/client.ts";
import { z } from "zod";
import { exec } from "@effectionx/process";
import { cliRuntime, cliShellCommand } from "@executablemd/test-support/launch";
import { useTemporary } from "./fixtures/repl/issue-883/sidekick-harness.ts";
import { createRequire } from "node:module";
import process from "node:process";
import { createPermissionBridge } from "../../acp/src/permission-bridge.ts";
import { useChildPresentations, responseNotification } from "../src/headless/presentations.ts";
import * as acp from "@agentclientprotocol/sdk";
import { createChildRequests } from "../src/headless/requests.ts";
import { Envelope, SidekickTransport } from "../src/sidekick-acp/protocol.ts";
import { useReplElicitation } from "../src/repl/elicitation.ts";
import { action, until } from "effection";
import { Elicitation } from "@executablemd/core";
import type { Scope } from "effection";
import type { AgentPromptEvent } from "@executablemd/agent/api";

const OWNER = "packages/cli/tests/repl-headless-clients.test.ts";

function stockRuntime(): string {
  return cliRuntime() === "bun" ? process.execPath : "node";
}

const conditional = {
  type: "object",
  additionalProperties: false,
  properties: {
    decision: { type: "string", enum: ["approve", "reject"] },
    reason: { type: "string" },
  },
  required: ["decision"],
  if: { properties: { decision: { type: "string", const: "approve" } }, required: ["decision"] },
  then: { required: ["reason"], properties: { reason: { type: "string", minLength: 8 } } },
};

function entryResponse(source: string): string {
  return `<Let as="code" select="code">\n\x60\x60\x60xmd\n${source}\n\x60\x60\x60\n</Let><REPL.EntryInput>{code}</REPL.EntryInput><REPL.Submit />`;
}

describe("headless presentation lifetime", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("releases more than 64 UI-resolved presentations after callbacks join and preserves an in-flight stale response", function* () {
    const held = yield* useHeadlessFixture();
    const questions = yield* useReplElicitation();
    let sequence = 0;
    const requests = createChildRequests(
      { ...held.root.owner, questions },
      held.root.session,
      () => `lifetime-${++sequence}`,
    );
    const scope = yield* useScope();
    let cycle = 0;
    let callbacks = 0;
    let released = 0;
    let retired = 0;
    let offered = 0;
    const outstanding = new Set<string>();
    const started = Array.from({ length: 66 }, () => withResolvers<void>());
    const finished = Array.from({ length: 66 }, () => withResolvers<void>());
    const late = withResolvers<acp.CreateElicitationResponse>();
    const classified = withResolvers<void>();
    const notices: XmdResponse[] = [];
    const client = new acp.ClientApp()
      .onNotification("session/update", ({ params }) => {
        if (params.update.sessionUpdate === "tool_call_update") {
          const output = z.object({ [XMD_RESPONSE]: XmdResponse }).parse(params.update.rawOutput);
          notices.push(output[XMD_RESPONSE]);
        }
      })
      .onRequest("elicitation/create", ({ signal }) =>
        scope.run(function* () {
          const index = cycle;
          callbacks++;
          try {
            started[index]?.resolve();
            if (index === 0) {
              return yield* late.operation;
            }
            return yield* action<acp.CreateElicitationResponse>((resolve) => {
              const abort = () => resolve({ action: "cancel" });
              signal.addEventListener("abort", abort);
              if (signal.aborted) {
                abort();
              }
              return () => signal.removeEventListener("abort", abort);
            });
          } finally {
            callbacks--;
            finished[index]?.resolve();
          }
        }),
      );
    let connection: acp.AgentConnection | undefined;
    yield* ensure(function* () {
      connection?.close();
      if (connection !== undefined) {
        yield* until(connection.closed);
      }
    });
    connection = new acp.AgentApp().connect(client);
    const transport = yield* SidekickTransport.expect();
    yield* SidekickTransport.set({
      ...transport,
      *connect() {
        let reply: unknown;
        return {
          descriptor: held.descriptor,
          wire: {
            *send(value) {
              const { id, request } = Envelope.parse(value);
              let result: unknown = null;
              if (request.method === "hello") {
                result = held.descriptor;
              } else if (request.method === "child-offer") {
                const offer = requests.offer(request.requestId);
                result = offer;
                if (offer !== null) {
                  outstanding.add(offer.presentationId);
                }
                offered++;
              } else if (request.method === "child-retire") {
                result = requests.retire(request.presentationId) ?? null;
                retired++;
                if (cycle === 0) {
                  late.resolve({ action: "accept", content: { decision: "reject" } });
                  yield* classified.operation;
                }
              } else if (request.method === "child-response") {
                result = requests.respond(request);
                expect(XmdResponse.parse(result)).toMatchObject({
                  event: "response",
                  outcome: "stale",
                });
                classified.resolve();
              } else if (request.method === "child-release") {
                expect(outstanding.delete(request.presentationId)).toBe(true);
                requests.release(request.presentationId);
                released++;
              } else {
                throw new Error(`Unexpected ${request.method}`);
              }
              reply = { id, kind: "value", value: result };
            },
            *receive() {
              return reply;
            },
            close() {},
          },
        };
      },
    });
    yield* scoped(function* () {
      const presentations = yield* useChildPresentations(
        held.path,
        held.descriptor,
        connection.client,
        "lifetime",
        true,
      );
      for (cycle = 0; cycle < 66; cycle++) {
        const changes = yield* questions.changes;
        const question = yield* spawn(() =>
          Elicitation.operations.elicit({ message: `UI question ${cycle}`, schema: conditional }),
        );
        let pending = questions.pending;
        while (pending === undefined) {
          yield* changes.next();
          pending = questions.pending;
        }
        yield* presentations.update(requests.list());
        yield* started[cycle]!.operation;
        expect(pending.submit({ decision: "reject" }).kind).toBe("answered");
        yield* question;
        yield* presentations.update([]);
        yield* finished[cycle]!.operation;
        expect(callbacks).toBe(0);
        expect(released).toBe(cycle + 1);
      }
    });
    expect(offered).toBe(66);
    expect(retired).toBe(66);
    expect(released).toBe(66);
    expect(outstanding.size).toBe(0);
    expect(
      notices.filter((notice) => notice.event === "response" && notice.outcome === "stale"),
    ).toHaveLength(1);
    yield* held.task.halt();
  });
});

describe("headless child ACP clients", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("H5: every closed response variant closes only its correlated presentation and retirement proves no answer", function* () {
    const issue = {
      instancePath: "/reason",
      schemaPath: "#/then/required",
      keyword: "required",
      params: { missingProperty: "reason" },
      message: "must have required property 'reason'",
    };
    const cases = [
      { kind: "question", event: "response", outcome: "accepted", status: "completed" },
      { kind: "permission", event: "response", outcome: "accepted", status: "completed" },
      { kind: "question", event: "response", outcome: "stale", status: "failed" },
      { kind: "permission", event: "response", outcome: "stale", status: "failed" },
      { kind: "question", event: "response", outcome: "not-submitted", status: "failed" },
      { kind: "permission", event: "response", outcome: "not-submitted", status: "failed" },
      {
        kind: "question",
        event: "response",
        outcome: "invalid",
        reason: "schema",
        issues: [issue],
        status: "failed",
      },
      {
        kind: "permission",
        event: "response",
        outcome: "invalid",
        reason: "option-not-offered",
        status: "failed",
      },
      {
        kind: "question",
        event: "response",
        outcome: "invalid",
        reason: "response-format",
        status: "failed",
      },
      {
        kind: "permission",
        event: "response",
        outcome: "invalid",
        reason: "response-format",
        status: "failed",
      },
      { kind: "question", event: "retired", reason: "request-ended", status: "completed" },
      { kind: "permission", event: "retired", reason: "request-ended", status: "completed" },
    ];
    for (const { status, ...payload } of cases) {
      const response = XmdResponse.parse({
        ...payload,
        requestId: "original-request",
        presentationId: "single-offer",
      });
      const notification = responseNotification("outer-mapping", response);
      expect(notification.sessionId).toBe("outer-mapping");
      expect(notification.update).toMatchObject({
        sessionUpdate: "tool_call_update",
        toolCallId: "single-offer",
        kind: "other",
        status,
        rawOutput: { "executablemd.xmd-response/v1": response },
      });
      expect(JSON.stringify(notification.update)).toContain("XMD");
      expect(XmdResponse.safeParse({ ...response, answer: "not a receipt member" }).success).toBe(
        false,
      );
      const event = xmdPromptEvent(response);
      if (response.event === "retired") {
        expect(event).toBeUndefined();
      } else {
        expect(event).toMatchObject({
          type:
            response.kind === "question" ? "question_answer_result" : "permission_decision_result",
          inputId: "single-offer",
          result: { status: response.outcome },
        });
      }
    }
    expect(
      XmdResponse.safeParse({
        kind: "question",
        requestId: "q",
        presentationId: "p",
        event: "response",
        outcome: "invalid",
        reason: "schema",
        issues: [],
      }).success,
    ).toBe(false);
  });
  it("H5/J4: the actual embedded ACP client continues two ordinary prompts in the exact child", function* () {
    const handles: string[] = [];
    const held = yield* useHeadlessFixture((input) => {
      handles.push(input.handle.sessionKey);
      return input;
    });
    const token = "retained-through-embedded-two-prompts";
    held.host.fake.script({
      reply: entryResponse(
        `<Let as="embeddedToken" value="${token}" /><Output>{embeddedToken}</Output>`,
      ),
    });
    held.host.fake.script({ reply: "<Output>Embedded first prompt finished.</Output>" });
    held.host.fake.script({ reply: "<REPL.Bindings />" });
    held.host.fake.script({ reply: `<Output>${token}</Output>` });
    const replies: string[] = [];
    for (const text of ["Save the embedded token.", "Read the saved embedded token."]) {
      const submitted = yield* held.root.session.submit(promptChild(text));
      if (!submitted.ok) {
        throw submitted.error;
      }
      const joined = yield* submitted.value.join();
      if (!joined.ok) {
        throw joined.error;
      }
      const output = yield* submitted.value.output();
      if (!output.ok) {
        throw output.error;
      }
      replies.push(output.value.output);
      expect(yield* requestAttachment(held.path, { method: "status" })).toMatchObject({
        owner: held.reference.sessionId,
        execution: held.descriptor.execution,
        conversation: held.descriptor.conversation,
        busy: false,
      });
    }
    expect(replies[0]).toContain("Embedded first prompt finished.");
    expect(replies[1]).toContain(token);
    expect(held.host.fake.prompts.at(-1)).toContain(token);
    expect(handles).toEqual([held.reference.sessionId, held.reference.sessionId]);
    console.log(
      JSON.stringify({
        journey: "J4",
        client: "embedded ACPX vendored runtime",
        sessionId: held.reference.sessionId,
        execution: held.descriptor.execution,
        conversation: held.descriptor.conversation,
        nativeHandleKeys: handles,
        token,
        replies,
        joinedExchanges: 2,
      }),
    );
    yield* held.task.halt();
  });
  it("H6/J4: stock ACPX displays the complete conditional question and capability refusal while the child stays pending", function* () {
    const held = yield* useHeadlessFixture(undefined, undefined, undefined, undefined, {}, [
      hostQuestion("Stock actual conditional question.", conditional),
    ]);
    const home = yield* useTemporary("xmd-headless-stock-form-home-");
    const stock = createRequire(new URL("../../acp/package.json", import.meta.url)).resolve("acpx");
    held.host.fake.script({
      reply: `<HostQuestion as="answer" />`,
    });
    held.host.fake.script({ reply: "<Output>Answered by another supported input.</Output>" });
    const child = yield* exec(stockRuntime(), {
      arguments: [
        stock,
        "--cwd",
        held.descriptor.cwd,
        "--format",
        "json",
        "--agent",
        cliShellCommand(["sidekick", "child-acp", "--session-id", held.reference.sessionId]),
        "exec",
        "Ask the conditional question.",
      ],
      cwd: held.descriptor.cwd,
      env: {
        HOME: home,
        PATH: cliRuntime() === "bun" ? "" : (process.env.PATH ?? ""),
        DENO_DIR: process.env.DENO_DIR ?? "",
        XMD_HEADLESS_ENDPOINT: held.path,
      },
    });
    let stdout = "";
    const refused = withResolvers<void>();
    yield* child.around({
      *stdout([bytes], next) {
        stdout += new TextDecoder().decode(bytes);
        if (stdout.includes("does not advertise form elicitation")) {
          refused.resolve();
        }
        yield* next(bytes);
      },
    });
    yield* refused.operation;
    expect(stdout).toContain("Stock actual conditional question.");
    expect(stdout).toContain("at least 8 characters");
    const status = z
      .object({ questionPending: z.boolean() })
      .passthrough()
      .parse(yield* requestAttachment(held.path, { method: "status" }));
    expect(status.questionPending).toBe(true);
    const notices = stdout
      .trim()
      .split("\n")
      .map((line) =>
        z
          .object({
            params: z
              .object({
                update: z
                  .object({
                    rawOutput: z.object({ "executablemd.xmd-response/v1": XmdResponse }).strict(),
                  })
                  .passthrough(),
              })
              .passthrough(),
          })
          .passthrough()
          .safeParse(JSON.parse(line)),
      );
    const refusal = notices.find(
      (one) =>
        one.success &&
        one.data.params.update.rawOutput["executablemd.xmd-response/v1"].event === "response",
    );
    if (refusal === undefined || !refusal.success) {
      throw new Error("Stock output omitted its readable response/refusal.");
    }
    const response = refusal.data.params.update.rawOutput["executablemd.xmd-response/v1"];
    expect(response).toMatchObject({ event: "response", outcome: "not-submitted" });
    const offer = z
      .object({ presentationId: z.string() })
      .passthrough()
      .parse(
        yield* requestAttachment(held.path, {
          method: "child-offer",
          requestId: response.requestId,
        }),
      );
    yield* requestAttachment(held.path, {
      method: "child-response",
      kind: "question",
      requestId: response.requestId,
      presentationId: offer.presentationId,
      value: { action: "accept", content: { decision: "approve", reason: "reviewed" } },
    });
    expect((yield* child.join()).code).toBe(0);
    expect(stdout).toContain("Answered by another supported input.");
    yield* held.task.halt();
  });
  it("J4: stock ACPX receives an offered permission and records its own default policy", function* () {
    const held = yield* useHeadlessFixture();
    const home = yield* useTemporary("xmd-headless-stock-permission-home-");
    const stock = createRequire(new URL("../../acp/package.json", import.meta.url)).resolve("acpx");
    held.host.fake.script({
      reply: entryResponse(
        '<Agent name="scribe"><Session name="native"><Prompt>Use the requested tool.</Prompt></Session></Agent>',
      ),
    });
    held.host.fake.script({
      requestsTool: "write the synthetic file",
      permissionChoices: [
        { optionId: "allow-this-one", name: "Allow once", kind: "allow_once" },
        { optionId: "reject-this-one", name: "Reject once", kind: "reject_once" },
      ],
      reply: "Tool completed.",
    });
    held.host.fake.script({ promptPrefix: "Permission decision request", manual: true });
    held.host.fake.script({ reply: "<Output>Stock permission exchange finished.</Output>" });
    const finished = yield* exec(stockRuntime(), {
      arguments: [
        stock,
        "--cwd",
        held.descriptor.cwd,
        "--format",
        "json",
        "--agent",
        cliShellCommand(["sidekick", "child-acp", "--session-id", held.reference.sessionId]),
        "exec",
        "Ask through the stock permission.",
      ],
      cwd: held.descriptor.cwd,
      env: {
        HOME: home,
        PATH: process.env.PATH ?? "",
        DENO_DIR: process.env.DENO_DIR ?? "",
        XMD_HEADLESS_ENDPOINT: held.path,
      },
    }).join();
    const stdout = finished.stdout;
    const line = z
      .object({
        method: z.string(),
        params: z
          .object({
            options: z.array(z.object({ optionId: z.string() }).passthrough()),
            _meta: z.object({
              "executablemd.xmd-permission/v1": z.object({ requestId: z.string() }).passthrough(),
            }),
          })
          .passthrough(),
      })
      .passthrough();
    const notice = z
      .object({
        params: z
          .object({
            update: z
              .object({
                rawOutput: z.object({ "executablemd.xmd-response/v1": XmdResponse }).strict(),
              })
              .passthrough(),
          })
          .passthrough(),
      })
      .passthrough();
    const traffic = stdout
      .trim()
      .split("\n")
      .map((raw) => JSON.parse(raw));
    const offers = traffic
      .map((one) => line.safeParse(one))
      .filter((one) => one.success && one.data.method === "session/request_permission")
      .map((one) => (one.success ? one.data : undefined))
      .filter((one): one is z.infer<typeof line> => one !== undefined);
    expect(offers.length).toBeGreaterThan(0);
    expect(offers[0]?.params.options.map((one) => one.optionId)).toEqual([
      "allow-this-one",
      "reject-this-one",
    ]);
    const requestId = offers[0]?.params._meta["executablemd.xmd-permission/v1"].requestId;
    const response = traffic
      .map((one) => notice.safeParse(one))
      .filter((one) => one.success)
      .map((one) => (one.success ? one.data : undefined))
      .filter((one): one is z.infer<typeof notice> => one !== undefined)
      .map((one) => one.params.update.rawOutput["executablemd.xmd-response/v1"])
      .find((one) => one.requestId === requestId);
    if (response === undefined) {
      throw new Error("Stock permission traffic omitted its readable response/refusal: " + stdout);
    }
    // Stock ACPX's own non-interactive policy, observed rather than assumed,
    // with no approve-all or other automatic-grant flag passed to it: it
    // denies by default, answering the exact offered rejecting option
    // itself — never the allowing one, and never a grant this repository
    // invented. The alternative branch covers the case where it instead
    // never submits one and the child's own request stays where it was.
    if (response.event === "response" && response.outcome === "accepted") {
      expect(held.host.fake.decisions).toEqual(["reject_once"]);
      expect(stdout).toContain("Stock permission exchange finished.");
    } else {
      expect(response).toMatchObject({ event: "response", outcome: "not-submitted" });
      expect(held.host.fake.decisions).toEqual([]);
      const status = z
        .object({ busy: z.boolean() })
        .passthrough()
        .parse(yield* requestAttachment(held.path, { method: "status" }));
      expect(status.busy).toBe(true);
      const offer = z
        .object({ presentationId: z.string() })
        .passthrough()
        .parse(yield* requestAttachment(held.path, { method: "child-offer", requestId }));
      yield* requestAttachment(held.path, {
        method: "child-response",
        kind: "permission",
        requestId,
        presentationId: offer.presentationId,
        value: { outcome: { outcome: "selected", optionId: "allow-this-one" } },
      });
    }
    yield* held.task.halt();
  });
  it("H5: actual permission choices use the original owner, invalid options remain pending and stale ACP cannot settle again", function* () {
    const offered = withResolvers<{ requestId: string; presentationId: string }>();
    const settled = withResolvers<void>();
    const held = yield* useHeadlessFixture(undefined, undefined, undefined, {
      permission(request) {
        offered.resolve(
          z
            .object({ requestId: z.string(), presentationId: z.string() })
            .strict()
            .parse(request.raw._meta?.["executablemd.xmd-permission/v1"]),
        );
      },
      event(event) {
        if (event.type === "tool_call") {
          const parsed = z
            .object({ "executablemd.xmd-response/v1": XmdResponse })
            .safeParse(event.rawOutput);
          const response = parsed.success ? parsed.data["executablemd.xmd-response/v1"] : undefined;
          if (
            response?.kind === "permission" &&
            response.event === "response" &&
            response.outcome === "accepted"
          ) {
            settled.resolve();
          }
        }
      },
    });
    held.host.fake.script({
      reply: entryResponse(
        '<Agent name="scribe"><Session name="native"><Prompt>Use the requested tool.</Prompt></Session></Agent>',
      ),
    });
    held.host.fake.script({
      requestsTool: "write the synthetic file",
      permissionChoices: [
        { optionId: "allow-this-one", name: "Allow once", kind: "allow_once" },
        { optionId: "reject-this-one", name: "Reject once", kind: "reject_once" },
      ],
      reply: "Tool completed.",
    });
    held.host.fake.script({ promptPrefix: "Permission decision request", manual: true });
    held.host.fake.script({ reply: "<Output>Permission exchange finished.</Output>" });
    const notices: AgentPromptEvent[] = [];
    const observing = yield* spawn(function* () {
      const updates = yield* held.root.session.agentChanges;
      while (true) {
        yield* updates.next();
        for (const turn of held.root.session.agent.turns) {
          notices.push(...(turn.inputResults ?? []));
        }
      }
    });
    const entry = yield* held.root.session.submit(promptChild("Run the tool entry."));
    if (!entry.ok) {
      throw entry.error;
    }
    const address = yield* offered.operation;
    const offer = z
      .object({
        input: z
          .object({ options: z.array(z.object({ optionId: z.string() }).passthrough()) })
          .passthrough(),
        presentationId: z.string(),
      })
      .strict();
    const first = offer.parse(
      yield* requestAttachment(held.path, { method: "child-offer", requestId: address.requestId }),
    );
    expect(first.input.options.map((one) => one.optionId)).toEqual([
      "allow-this-one",
      "reject-this-one",
    ]);
    const badFormat = XmdResponse.parse(
      yield* requestAttachment(held.path, {
        method: "child-response",
        kind: "permission",
        requestId: address.requestId,
        presentationId: first.presentationId,
        value: { approve: true },
      }),
    );
    expect(badFormat).toMatchObject({
      event: "response",
      outcome: "invalid",
      reason: "response-format",
    });
    const another = offer.parse(
      yield* requestAttachment(held.path, { method: "child-offer", requestId: address.requestId }),
    );
    const unoffered = XmdResponse.parse(
      yield* requestAttachment(held.path, {
        method: "child-response",
        kind: "permission",
        requestId: address.requestId,
        presentationId: another.presentationId,
        value: { outcome: { outcome: "selected", optionId: "approve-all" } },
      }),
    );
    expect(unoffered).toMatchObject({
      event: "response",
      outcome: "invalid",
      reason: "option-not-offered",
    });
    const chosen = offer.parse(
      yield* requestAttachment(held.path, { method: "child-offer", requestId: address.requestId }),
    );
    const inputChanges = yield* held.root.session.agentChanges;
    let parentInput = held.root.session.agent.requests[0];
    while (parentInput === undefined) {
      yield* inputChanges.next();
      parentInput = held.root.session.agent.requests[0];
    }
    expect(held.root.session.permissions.choose(parentInput.key, "allow-this-one")).toBe(true);
    yield* settled.operation;
    const stale = XmdResponse.parse(
      yield* requestAttachment(held.path, {
        method: "child-response",
        kind: "permission",
        requestId: address.requestId,
        presentationId: chosen.presentationId,
        value: { outcome: { outcome: "selected", optionId: "reject-this-one" } },
      }),
    );
    expect(stale).toMatchObject({ event: "response", outcome: "stale" });
    const result = yield* entry.value.join();
    if (!result.ok) {
      throw result.error;
    }
    yield* observing.halt();
    expect(held.host.fake.responses.map((response) => response.optionId)).toEqual([
      "allow-this-one",
    ]);
    expect(held.root.session.agent.requests).toHaveLength(0);
    expect(notices.some((one) => one.type === "permission_decision_result")).toBe(true);
    yield* held.task.halt();
  });
  it("H6: subscriber-scope input is absent for pre-abort and retirement joins its original callback", function* () {
    const bridge = createPermissionBridge();
    const ready = withResolvers<Scope>();
    const started = withResolvers<void>();
    const finishing = withResolvers<void>();
    const release = withResolvers<void>();
    let asked = 0;
    let removed = false;
    const subscriber = yield* spawn(function* () {
      yield* Elicitation.around(
        {
          *elicit() {
            asked += 1;
            yield* ensure(function* () {
              finishing.resolve();
              yield* release.operation;
              removed = true;
            });
            started.resolve();
            yield* suspend();
            return {};
          },
        },
        { at: "min" },
      );
      ready.resolve(yield* useScope());
      yield* suspend();
    });
    const scope = yield* ready.operation;
    const registration = bridge.register(
      "outer",
      scope,
      { sessionKey: "original", cwd: "/work" },
      function* () {
        return { acpSessionId: "outer" };
      },
    );
    const request = {
      sessionId: "outer",
      mode: "form",
      message: "Actual conditional question",
      requestedSchema: { type: "object", properties: {} },
      _meta: {
        "executablemd.xmd-question/v1": {
          requestId: "original-question",
          presentationId: "original-presentation",
          schema: conditional,
        },
      },
    };
    const aborted = new AbortController();
    aborted.abort();
    expect(yield* registration.elicitation(request, aborted.signal)).toEqual({ action: "cancel" });
    expect(asked).toBe(0);
    const callback = yield* spawn(() =>
      registration.elicitation(request, new AbortController().signal),
    );
    yield* started.operation;
    let joined = false;
    const retiring = yield* spawn(function* () {
      yield* registration.retire("original-presentation");
      joined = true;
    });
    yield* finishing.operation;
    expect(joined).toBe(false);
    expect(removed).toBe(false);
    release.resolve();
    yield* retiring;
    expect(removed).toBe(true);
    expect(asked).toBe(1);
    yield* callback.halt();
    expect(yield* registration.elicitation(request, new AbortController().signal)).toEqual({
      action: "cancel",
    });
    expect(asked).toBe(1);
    registration.unregister();
    yield* subscriber.halt();
  });

  it("H6: Prompt teardown withdraws actual question and permission callbacks without fabricating decisions", function* () {
    for (const kind of ["question", "permission"]) {
      yield* scoped(function* () {
        const offered = withResolvers<string>();
        const held = yield* useHeadlessFixture(
          (input) => {
            const original = input.onElicitation;
            if (original === undefined) {
              throw new Error("The capable callback is absent.");
            }
            return {
              ...input,
              onElicitation(request, context) {
                offered.resolve(
                  z
                    .object({ requestId: z.string() })
                    .passthrough()
                    .parse(request._meta?.["executablemd.xmd-question/v1"]).requestId,
                );
                return original(request, context);
              },
            };
          },
          undefined,
          undefined,
          {
            permission(request) {
              offered.resolve(
                z
                  .object({ requestId: z.string() })
                  .passthrough()
                  .parse(request.raw._meta?.["executablemd.xmd-permission/v1"]).requestId,
              );
            },
          },
          {},
          [hostQuestion("Keep the original child question pending.", conditional)],
        );
        if (kind === "question") {
          held.host.fake.script({
            reply: `<HostQuestion as="answer" />`,
          });
        } else {
          held.host.fake.script({
            reply: entryResponse(
              '<Agent name="scribe"><Session name="tool"><Prompt>Use the native tool.</Prompt></Session></Agent>',
            ),
          });
          held.host.fake.script({ requestsTool: "Write", reply: "Completed native work." });
        }
        const questions = yield* held.root.session.elicitation.changes;
        const permissions = yield* held.root.session.agentChanges;
        const entry = yield* held.root.session.submit(
          promptChild("Offer input without answering it."),
        );
        if (!entry.ok) {
          throw entry.error;
        }
        if (kind === "question") {
          while (held.root.session.elicitation.pending === undefined) {
            yield* questions.next();
          }
        } else {
          while (held.root.session.agent.requests.length === 0) {
            yield* permissions.next();
          }
        }
        const requestId = yield* offered.operation;
        const original = z
          .object({ presentationId: z.string() })
          .passthrough()
          .parse(yield* requestAttachment(held.path, { method: "child-offer", requestId }));
        const stopped = yield* held.root.session.stopEntry(entry.value.entry);
        if (!stopped.ok) {
          throw stopped.error;
        }
        expect(held.root.session.elicitation.pending).toBeUndefined();
        expect(held.root.session.agent.requests).toHaveLength(0);
        expect(held.host.fake.decisions).toEqual([]);
        expect(yield* requestAttachment(held.path, { method: "status" })).toMatchObject({
          owner: held.reference.sessionId,
        });
        if (kind === "permission") {
          const stillPending = z
            .object({ input: z.object({ kind: z.string() }).passthrough() })
            .passthrough()
            .parse(yield* requestAttachment(held.path, { method: "child-offer", requestId }));
          expect(stillPending.input.kind).toBe(kind);
        } else {
          const stale = yield* requestAttachment(held.path, {
            method: "child-response",
            kind: "question",
            requestId,
            presentationId: original.presentationId,
            value: { action: "accept", content: { decision: "reject" } },
          });
          expect(stale).toMatchObject({ event: "response", outcome: "stale" });
        }
        yield* held.task.halt();
      });
    }
  });

  it("H6: parent termination joins a pending native permission callback without a decision", function* () {
    const held = yield* useHeadlessFixture();
    held.host.fake.script({
      reply: entryResponse(
        '<Agent name="scribe"><Session name="tool"><Prompt>Use the native tool.</Prompt></Session></Agent>',
      ),
    });
    held.host.fake.script({ requestsTool: "Write", reply: "Completed native work." });
    const changes = yield* held.root.session.agentChanges;
    const entry = yield* held.root.session.submit(promptChild("Wait for permission."));
    if (!entry.ok) {
      throw entry.error;
    }
    while (held.root.session.agent.requests.length === 0) {
      yield* changes.next();
    }
    yield* held.task.halt();
    expect(held.host.fake.decisions).toEqual([]);
  });

  it("H6: malformed callback metadata fails and joins the actual local runtime while the parent-owned child survives", function* () {
    const closing = withResolvers<void>();
    const release = withResolvers<void>();
    const held = yield* useHeadlessFixture(
      (input) => {
        const original = input.onElicitation;
        if (original === undefined) {
          throw new Error("The embedded XMD callback was not installed.");
        }
        return {
          ...input,
          onElicitation: (request, context) => original({ ...request, _meta: {} }, context),
        };
      },
      undefined,
      undefined,
      {
        *beforeClose() {
          closing.resolve();
          yield* release.operation;
        },
      },
      {},
      [hostQuestion("Actual failing callback.", conditional)],
    );
    held.host.fake.script({
      reply: `<HostQuestion as="answer" />`,
    });
    const sent = yield* held.root.session.submit(promptChild("Ask through the failing callback."));
    if (!sent.ok) {
      throw sent.error;
    }
    let finished = false;
    const joining = yield* spawn(function* () {
      const result = yield* sent.value.join();
      finished = true;
      return result;
    });
    yield* closing.operation;
    expect(finished).toBe(false);
    release.resolve();
    const result = yield* joining;
    expect(result.ok).toBe(false);
    expect(held.root.session.elicitation.pending).toBeUndefined();
    const status = z
      .object({ busy: z.boolean() })
      .passthrough()
      .parse(yield* requestAttachment(held.path, { method: "status" }));
    expect(status.busy).toBe(false);
    expect(held.host.fake.prompts).toHaveLength(1);
    yield* held.task.halt();
  });
  it("H6: a malformed B result fails and joins the actual local runtime while the parent-owned child survives", function* () {
    const closing = withResolvers<void>();
    const release = withResolvers<void>();
    const held = yield* useHeadlessFixture(
      // Accept the question outright, exactly as the embedded client would,
      // without ever routing it through this process's own elicitation
      // drawer: this witness is about the B result `consumeTurn` reads back,
      // not about the A-side question-answering path the other H5/H6 cases
      // already cover.
      (input) => ({
        ...input,
        onElicitation: () =>
          Promise.resolve({
            action: "accept",
            content: { decision: "approve", reason: "reviewed" },
          }),
      }),
      undefined,
      undefined,
      {
        // Corrupt exactly the accepted B result as `consumeTurn` reads it off
        // the real ACP tool_call stream, rather than the A-side request
        // `_meta` the callback-metadata case above corrupts.
        transform(event) {
          if (
            event.type !== "tool_call" ||
            event.rawOutput === null ||
            typeof event.rawOutput !== "object" ||
            !(XMD_RESPONSE in event.rawOutput)
          ) {
            return event;
          }
          const response = Reflect.get(event.rawOutput, XMD_RESPONSE);
          if (
            typeof response !== "object" ||
            response === null ||
            Reflect.get(response, "event") !== "response" ||
            Reflect.get(response, "outcome") !== "accepted"
          ) {
            return event;
          }
          return { ...event, rawOutput: { [XMD_RESPONSE]: { not: "a valid response" } } };
        },
        *beforeClose() {
          closing.resolve();
          yield* release.operation;
        },
      },
      {},
      [hostQuestion("Actual failing B result.", conditional)],
    );
    held.host.fake.script({
      reply: `<HostQuestion as="answer" />`,
    });
    const sent = yield* held.root.session.submit(
      promptChild("Ask through the malformed B result."),
    );
    if (!sent.ok) {
      throw sent.error;
    }
    let finished = false;
    const joining = yield* spawn(function* () {
      const result = yield* sent.value.join();
      finished = true;
      return result;
    });
    // The malformed B result fails `XmdResponse.parse` inside `consumeTurn`'s
    // own reading loop. Holding `beforeClose` open proves the parent Prompt
    // cannot finish before that local cleanup joins.
    yield* closing.operation;
    expect(finished).toBe(false);
    expect(held.root.session.elicitation.pending).toBeUndefined();
    release.resolve();
    const result = yield* joining;
    expect(result.ok).toBe(false);
    if (!result.ok) {
      // The retained cause: the public result carries an `AgentPromptError`,
      // but its message still names the exact `XmdResponse.parse` failure —
      // the corrupted payload's own unrecognized "not" key — rather than a
      // generic, unattributed failure.
      expect(result.error.message).toContain("Unrecognized key");
      expect(result.error.message).toContain('"not"');
    }
    const status = z
      .object({ busy: z.boolean() })
      .passthrough()
      .parse(yield* requestAttachment(held.path, { method: "status" }));
    expect(status.busy).toBe(false);
    // Exactly the one asking prompt, and at most the child's own ordinary
    // automatic-feedback round over the answer it actually received — which
    // may or may not have been reached yet when the outer turn's own
    // cancellation won the race against it. A resubmission of the original
    // request, not merely a second prompt, is what would actually prove a
    // resend — so check the one discriminator that tells them apart: no
    // later prompt repeats the original request text.
    expect(held.host.fake.prompts.length).toBeGreaterThanOrEqual(1);
    expect(held.host.fake.prompts.length).toBeLessThanOrEqual(2);
    expect(held.host.fake.prompts[0]).toContain("Ask through the malformed B result.");
    for (const later of held.host.fake.prompts.slice(1)) {
      expect(later).not.toContain("Ask through the malformed B result.");
    }
    yield* held.task.halt();
  });
  it("H6/J5: a lost B notification remains unknown through the ordinary terminal path, with no resend", function* () {
    const notices: AgentPromptEvent[] = [];
    const held = yield* useHeadlessFixture(
      (input) => ({
        ...input,
        onElicitation: () =>
          Promise.resolve({
            action: "accept",
            content: { decision: "approve", reason: "reviewed" },
          }),
      }),
      undefined,
      undefined,
      {
        // The underlying request is genuinely answered — `requests.ts` settles
        // it for real — but its matching B outcome notification never reaches
        // the consumer: strip it from the wire event `consumeTurn` reads,
        // leaving an ordinary tool_call_update carrying no XMD marker at all.
        transform(event) {
          if (
            event.type !== "tool_call" ||
            event.rawOutput === null ||
            typeof event.rawOutput !== "object" ||
            !(XMD_RESPONSE in event.rawOutput)
          ) {
            return event;
          }
          const response = Reflect.get(event.rawOutput, XMD_RESPONSE);
          if (
            typeof response !== "object" ||
            response === null ||
            Reflect.get(response, "event") !== "response" ||
            Reflect.get(response, "outcome") !== "accepted"
          ) {
            return event;
          }
          return { ...event, rawOutput: {} };
        },
      },
      {},
      [hostQuestion("Lost B notification question.", conditional)],
    );
    held.host.fake.script({
      reply: `<HostQuestion as="answer" />`,
    });
    held.host.fake.script({ reply: "<Output>Completed after a lost notification.</Output>" });
    const observing = yield* spawn(function* () {
      const updates = yield* held.root.session.agentChanges;
      while (true) {
        yield* updates.next();
        for (const turn of held.root.session.agent.turns) {
          notices.push(...(turn.inputResults ?? []));
        }
      }
    });
    const entry = yield* held.root.session.submit(
      promptChild("Ask through a lost B notification."),
    );
    if (!entry.ok) {
      throw entry.error;
    }
    const completed = yield* entry.value.join();
    if (!completed.ok) {
      throw completed.error;
    }
    const output = yield* entry.value.output();
    if (!output.ok) {
      throw output.error;
    }
    expect(output.value.output).toContain("Completed after a lost notification.");
    yield* observing.halt();
    // Unknown is the absence of a matching outcome, not a synthesized one:
    // no question_answer_result ever appears for this exchange, and the
    // ordinary terminal path completes exactly once with no resend — the
    // second recorded prompt is the child's own ordinary automatic-feedback
    // round over the answer it actually received, not a retry of anything.
    // A resend would repeat the original request text; a feedback round
    // instead carries the answer — that is the discriminator, not the count.
    expect(notices.some((one) => one.type === "question_answer_result")).toBe(false);
    expect(held.host.fake.prompts).toHaveLength(2);
    expect(held.host.fake.prompts[0]).toContain("Ask through a lost B notification.");
    expect(held.host.fake.prompts[1]).not.toContain("Ask through a lost B notification.");
    yield* held.task.halt();
  });
  it("H5/J4: stock ACPX sends two actual prompts to the exact live child", function* () {
    const held = yield* useHeadlessFixture();
    const home = yield* useTemporary("xmd-headless-stock-home-");
    const stock = createRequire(new URL("../../acp/package.json", import.meta.url)).resolve("acpx");
    const version = yield* exec(stockRuntime(), { arguments: [stock, "--version"] }).join();
    expect(version.stdout.trim()).toBe("0.27.4");
    const token = "retained-through-stock-two-prompts";
    const source = `<Let as="savedToken" value="${token}" /><Output>{savedToken}</Output>`;
    held.host.fake.script({
      reply: `<Let as="code" select="code">\n\x60\x60\x60xmd\n${source}\n\x60\x60\x60\n</Let><REPL.EntryInput>{code}</REPL.EntryInput><REPL.Submit />`,
    });
    held.host.fake.script({ reply: "<Output>First prompt finished.</Output>" });
    held.host.fake.script({ reply: "<REPL.Bindings />" });
    held.host.fake.script({ reply: `<Output>${token}</Output>` });
    for (const prompt of ["Save the token in a binding.", "Read the saved token."]) {
      const result = yield* exec(stockRuntime(), {
        arguments: [
          stock,
          "--cwd",
          held.descriptor.cwd,
          "--format",
          "json",
          "--agent",
          cliShellCommand(["sidekick", "child-acp", "--session-id", held.reference.sessionId]),
          "exec",
          prompt,
        ],
        cwd: held.descriptor.cwd,
        env: {
          HOME: home,
          PATH: process.env.PATH ?? "",
          DENO_DIR: process.env.DENO_DIR ?? "",
          XMD_HEADLESS_ENDPOINT: held.path,
        },
      }).join();
      if (result.code !== 0) {
        throw new Error(`Stock ACPX failed: ${result.stderr}\n${result.stdout}`);
      }
      for (const line of result.stdout.trim().split("\n")) {
        JSON.parse(line);
      }
      expect(result.stdout).toContain(prompt.startsWith("Save") ? "First prompt finished." : token);
    }
    expect(held.host.fake.prompts.at(-1)).toContain(token);
    console.log(
      JSON.stringify({
        client: "stock acpx",
        version: version.stdout.trim(),
        sessionId: held.reference.sessionId,
        execution: held.descriptor.execution,
        conversation: held.descriptor.conversation,
        token,
        prompts: held.host.fake.prompts.length,
      }),
    );
    held.host.fake.script({ reply: "partial native failure", stopReason: "max_tokens" });
    const failed = yield* exec(stockRuntime(), {
      arguments: [
        stock,
        "--cwd",
        held.descriptor.cwd,
        "--format",
        "json",
        "--agent",
        cliShellCommand(["sidekick", "child-acp", "--session-id", held.reference.sessionId]),
        "exec",
        "Exercise the actual failure channel.",
      ],
      cwd: held.descriptor.cwd,
      env: {
        HOME: home,
        PATH: process.env.PATH ?? "",
        DENO_DIR: process.env.DENO_DIR ?? "",
        XMD_HEADLESS_ENDPOINT: held.path,
      },
    }).join();
    expect(failed.code).not.toBe(0);
    const failureTraffic = failed.stdout
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(failureTraffic.length).toBeGreaterThan(0);
    expect(JSON.stringify(failureTraffic)).toContain("max_tokens");
    expect(failed.stdout).not.toContain("\x1b[");
    yield* held.task.halt();
  });
  it("H5/H6: the actual embedded client presents the full question in its subscriber scope", function* () {
    const offers: unknown[] = [];
    const wireResults: { response: XmdResponse; status: string | undefined }[] = [];
    const held = yield* useHeadlessFixture(
      (input) => {
        const original = input.onElicitation;
        if (original === undefined) {
          throw new Error("The embedded callback is absent.");
        }
        return {
          ...input,
          onElicitation: (request, context) => {
            offers.push(request);
            return offers.length === 1
              ? Promise.resolve({ action: "accept", content: { decision: "approve" } })
              : original(request, context);
          },
        };
      },
      undefined,
      undefined,
      {
        event(event) {
          if (event.type === "tool_call") {
            const result = z
              .object({ "executablemd.xmd-response/v1": XmdResponse })
              .strict()
              .safeParse(event.rawOutput);
            if (result.success) {
              wireResults.push({
                response: result.data["executablemd.xmd-response/v1"],
                status: event.status,
              });
            }
          }
        },
      },
      {},
      [hostQuestion("Continue with deployment?", conditional)],
    );
    held.host.fake.script({
      reply: `<HostQuestion as="answer" /><Output>Answer accepted.</Output>`,
    });
    held.host.fake.script({ reply: "<Output>Completed requested work.</Output>" });
    const changes = yield* held.root.session.elicitation.changes;
    const notices: AgentPromptEvent[] = [];
    const observing = yield* spawn(function* () {
      const updates = yield* held.root.session.agentChanges;
      while (true) {
        yield* updates.next();
        for (const turn of held.root.session.agent.turns) {
          notices.push(...(turn.inputResults ?? []));
        }
      }
    });
    const entry = yield* held.root.session.submit(promptChild("Ask the conditional question."));
    if (!entry.ok) {
      throw entry.error;
    }
    const question = yield* race([
      (function* () {
        let pending = held.root.session.elicitation.pending;
        while (pending === undefined) {
          pending = (yield* changes.next()).value;
        }
        return pending;
      })(),
      (function* (): Operation<never> {
        const result = yield* entry.value.join();
        if (!result.ok) {
          throw result.error;
        }
        throw new Error("The entry ended without presenting its child question.");
      })(),
    ]);
    expect(question.message).toContain("Continue with deployment?");
    expect(question.schema).toEqual(conditional);
    const offered = z
      .array(
        z.object({
          requestedSchema: z.object({
            required: z.array(z.string()),
            properties: z.record(z.string(), z.unknown()),
          }),
          message: z.string(),
          _meta: z.object({
            "executablemd.xmd-question/v1": z
              .object({ requestId: z.string(), presentationId: z.string(), schema: z.unknown() })
              .strict(),
          }),
        }),
      )
      .parse(offers);
    expect(offered).toHaveLength(2);
    expect(offered[0]?.requestedSchema.required).toEqual(["decision"]);
    expect(offered[0]?.message).toContain("at least 8 characters");
    expect(offered[0]?._meta["executablemd.xmd-question/v1"].schema).toEqual(conditional);
    expect(offered[0]?._meta["executablemd.xmd-question/v1"].requestId).toBe(
      offered[1]?._meta["executablemd.xmd-question/v1"].requestId,
    );
    expect(offered[0]?._meta["executablemd.xmd-question/v1"].presentationId).not.toBe(
      offered[1]?._meta["executablemd.xmd-question/v1"].presentationId,
    );
    const invalid = question.submit({ decision: "approve" });
    expect(invalid.kind).toBe("invalid");
    expect(held.root.session.elicitation.pending).toBe(question);
    const accepted = question.submit({ decision: "approve", reason: "reviewed" });
    expect(accepted.kind).toBe("answered");
    const completed = yield* entry.value.join();
    if (!completed.ok) {
      throw completed.error;
    }
    const output = yield* entry.value.output();
    if (!output.ok) {
      throw output.error;
    }
    expect(output.value.output).toContain("Completed requested work.");
    expect(output.value.output).not.toContain("question_answer_result");
    expect(held.root.session.elicitation.pending).toBeUndefined();
    yield* observing.halt();
    expect(
      wireResults.some(
        (one) =>
          one.response.event === "response" &&
          one.response.outcome === "invalid" &&
          one.status === "failed",
      ),
    ).toBe(true);
    expect(
      wireResults.some(
        (one) =>
          one.response.event === "response" &&
          one.response.outcome === "accepted" &&
          one.status === "completed",
      ),
    ).toBe(true);
    expect(
      notices.some(
        (one) => one.type === "question_answer_result" && one.result.status === "invalid",
      ),
    ).toBe(true);
    expect(
      notices.some(
        (one) => one.type === "question_answer_result" && one.result.status === "accepted",
      ),
    ).toBe(true);
    yield* held.task.halt();
  });

  it("H5: a typed answer to fields is judged by its types and settles the original question", function* () {
    const held = yield* useHeadlessFixture();
    const child = held.children[0];
    if (child === undefined) {
      throw new Error("No child was opened.");
    }
    held.host.fake.script({
      reply: [
        '<Elicit as="answer">',
        "Who opens the depot?",
        "",
        '<Form.Input name="vans" label="Vans" type="number" required />',
        '<Form.Input name="announce" label="Announce it" type="boolean" />',
        '<Form.Input name="note" label="Note" />',
        '<Form.Secret name="code" label="Door code" required />',
        "</Elicit>",
      ].join("\n"),
    });
    held.host.fake.script({ reply: "<Output>Depot noted.</Output>" });
    const changes = yield* child.owner.questions.changes;
    const mapping = z
      .object({ attachment: z.string() })
      .strict()
      .parse(yield* requestAttachment(held.path, { method: "attach", cwd: held.descriptor.cwd }));
    const received = withResolvers<string>();
    const snapshots: unknown[] = [];
    const sent = yield* spawn(() =>
      requestAttachment(
        held.path,
        { method: "prompt", attachment: mapping.attachment, text: "Open the depot." },
        function* (raw) {
          snapshots.push(raw);
          const { inputs } = z
            .object({ inputs: z.array(z.object({ requestId: z.string() }).passthrough()) })
            .passthrough()
            .parse(raw);
          if (inputs[0] !== undefined) {
            received.resolve(inputs[0].requestId);
          }
        },
      ),
    );
    const requestId = yield* received.operation;
    let pending = child.owner.questions.pending;
    while (pending === undefined) {
      pending = (yield* changes.next()).value;
    }
    const answered = function* (content: Record<string, unknown>) {
      const { presentationId } = z
        .object({ presentationId: z.string() })
        .passthrough()
        .parse(yield* requestAttachment(held.path, { method: "child-offer", requestId }));
      return XmdResponse.parse(
        yield* requestAttachment(held.path, {
          method: "child-response",
          kind: "question",
          requestId,
          presentationId,
          value: { action: "accept", content },
        }),
      );
    };
    const code = String(Math.floor(100000 + Math.random() * 900000));
    const wrong: readonly [Record<string, unknown>, string][] = [
      [{ vans: "3", code }, "/vans"],
      [{ vans: 3, announce: "true", code }, "/announce"],
      [{ vans: 3, code: 7 }, "/code"],
      [{ vans: 3 }, "/code"],
      [{ code }, "/vans"],
      [{ vans: 3, code, other: false }, "/other"],
    ];
    for (const [content, instancePath] of wrong) {
      const refused = yield* answered(content);
      expect({ content, refused }).toMatchObject({
        content,
        refused: { outcome: "invalid", reason: "schema", issues: [{ instancePath }] },
      });
      expect(JSON.stringify(refused).includes(code)).toBe(false);
      expect(child.owner.questions.pending).toBe(pending);
    }
    expect(yield* answered({ vans: 3, code })).toMatchObject({ outcome: "accepted", requestId });
    const ended = yield* sent;
    expect(JSON.stringify(ended)).toContain("Depot noted.");
    expect(JSON.stringify([snapshots, ended, held.host.fake.prompts]).includes(code)).toBe(false);
    const heard = held.host.fake.prompts.at(-1) ?? "";
    expect(heard).toContain('"vans": 3');
    expect(heard).toContain('"announce": false');
    expect(heard).toContain('"code": "[redacted]"');
    expect(heard).not.toContain('"note"');
    yield* held.task.halt();
  });

  it("H5: the original validator rejects an invalid answer and a stale presentation reaches no successor", function* () {
    const held = yield* useHeadlessFixture(undefined, undefined, undefined, undefined, {}, [
      hostQuestion("Continue with deployment?", conditional),
    ]);
    held.host.fake.script({
      reply: `<HostQuestion as="answer" /><Output>Answered.</Output>`,
    });
    held.host.fake.script({ reply: "<Output>Done.</Output>" });
    const mapping = z
      .object({ attachment: z.string() })
      .strict()
      .parse(yield* requestAttachment(held.path, { method: "attach", cwd: held.descriptor.cwd }));
    const received = withResolvers<string>();
    const sent = yield* spawn(() =>
      requestAttachment(
        held.path,
        { method: "prompt", attachment: mapping.attachment, text: "Ask the question." },
        function* (raw) {
          const data = z
            .object({
              inputs: z
                .array(z.object({ kind: z.string(), requestId: z.string() }).passthrough())
                .optional(),
            })
            .passthrough()
            .parse(raw);
          const pending = data.inputs?.find((one) => one.kind === "question");
          if (pending !== undefined) {
            received.resolve(pending.requestId);
          }
        },
      ),
    );
    const requestId = yield* race([
      received.operation,
      (function* (): Operation<never> {
        const result = yield* sent;
        throw new Error(
          "The exchange ended without a question: " +
            JSON.stringify({ result, feedback: held.host.fake.prompts.slice(1) }),
        );
      })(),
      (function* (): Operation<never> {
        yield* sleep(10000);
        throw new Error("The child did not publish a question before the diagnostic deadline.");
      })(),
    ]);
    const offer = z.object({ presentationId: z.string() }).passthrough();
    const old = offer.parse(
      yield* requestAttachment(held.path, { method: "child-offer", requestId }),
    );
    const first = offer.parse(
      yield* requestAttachment(held.path, { method: "child-offer", requestId }),
    );
    const invalid = XmdResponse.parse(
      yield* requestAttachment(held.path, {
        method: "child-response",
        kind: "question",
        requestId,
        presentationId: first.presentationId,
        value: { action: "accept", content: { decision: "approve" } },
      }),
    );
    expect(invalid).toMatchObject({ event: "response", outcome: "invalid", reason: "schema" });
    if (
      invalid.event === "response" &&
      invalid.outcome === "invalid" &&
      invalid.reason === "schema"
    ) {
      expect(invalid.issues.length).toBeGreaterThan(0);
    }
    const corrected = offer.parse(
      yield* requestAttachment(held.path, { method: "child-offer", requestId }),
    );
    expect(corrected.presentationId).not.toBe(first.presentationId);
    const accepted = XmdResponse.parse(
      yield* requestAttachment(held.path, {
        method: "child-response",
        kind: "question",
        requestId,
        presentationId: corrected.presentationId,
        value: { action: "accept", content: { decision: "approve", reason: "reviewed" } },
      }),
    );
    expect(accepted).toMatchObject({ event: "response", outcome: "accepted", requestId });
    const stale = XmdResponse.parse(
      yield* requestAttachment(held.path, {
        method: "child-response",
        kind: "question",
        requestId,
        presentationId: old.presentationId,
        value: { action: "accept", content: { decision: "reject" } },
      }),
    );
    expect(stale).toMatchObject({ event: "response", outcome: "stale" });
    yield* race([
      sent,
      (function* (): Operation<never> {
        yield* sleep(10000);
        throw new Error("The answered child exchange did not join before the diagnostic deadline.");
      })(),
    ]);
    yield* held.task.halt();
  });
});
