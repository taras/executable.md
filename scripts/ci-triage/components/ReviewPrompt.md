---
required: [source, repo, model, effort]
props:
  source: { type: object, description: Authoritative CI run and attempt identity }
  repo: { type: string, description: Repository supplying the original evidence }
  model: { type: string, description: Exact OpenAI model identifier }
  effort: { type: string, description: OpenAI reasoning effort for this request }
---

# Review unresolved CI evidence

The instructions are read into live evaluation from [Prompt.md](../Prompt.md).
Each case has its own original attempt and bounded log, artifact, or source
references. An exact assertion match strengthens the evidence. Other failures
still receive a judgment on what is available. The gateway permits no tools.
Prompt text, credentials and raw replies stay in live evaluation.

<TempDir as="reviewDirectory" />

```js eval
const reviewStage = "Check whether unresolved original evidence can be reviewed";
const reviewConfiguration = { model: props.model, effort: props.effort };
```

```js ephemeral eval
import { action, all, createContext, ensure, run, until } from "effection";
import { ensureDir, readTextFile, writeTextFile } from "@effectionx/fs";
import { timebox } from "@effectionx/timebox";
import { createServer } from "node:http";
import process from "node:process";
import { scanSecrets } from "@executablemd/core";

const LiveEvidence = createContext("main-health.triage.evidence");
const { candidates, scenarioSource, capture, report, judgments } = yield* LiveEvidence.expect();
const { source, repo, model, effort } = props;

const assertionSchema = {
  type: "object",
  additionalProperties: false,
  required: ["diagnosis", "log", "source"],
  properties: {
    diagnosis: { type: "string", enum: ["text-wait-timeout", "insufficient-evidence"] },
    log: { type: "integer" },
    source: { type: "integer" },
  },
};

const fallbackSchema = {
  type: "object",
  additionalProperties: false,
  required: ["diagnosis", "reference", "hypothesis"],
  properties: {
    diagnosis: { type: "string", enum: ["observed-symptom", "insufficient-evidence"] },
    reference: { type: ["string", "null"] },
    hypothesis: {
      type: ["string", "null"],
      enum: [null, "test behavior", "test harness", "runner or infrastructure"],
    },
  },
};

function excerpt(text, length) {
  return text.replace(/[\p{Cc}\p{Cf}]/gu, " ").slice(0, length);
}

function* readLimited(stream, limit) {
  const chunks = stream[Symbol.asyncIterator]();
  const decoder = new TextDecoder();
  let size = 0;
  let result = "";
  while (true) {
    const chunk = yield* until(chunks.next());
    if (chunk.done) {
      return result + decoder.decode();
    }
    size += chunk.value.length;
    if (size > limit) {
      throw new Error("Review response over byte limit.");
    }
    result += decoder.decode(chunk.value, { stream: true });
  }
}

function matchesModel(actual) {
  if (actual === model) {
    return true;
  }
  return typeof actual === "string" && !/-\d{4}-\d{2}-\d{2}$/.test(model) &&
    actual.startsWith(model + "-") && /^\d{4}-\d{2}-\d{2}$/.test(actual.slice(model.length + 1));
}

function respondWith(answer) {
  return async (incoming, outgoing) => {
    const response = await answer(incoming);
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(await response.text());
  };
}

function* askCodex(evidence, key, schema, index) {
  const instructions = (yield* readTextFile("scripts/ci-triage/Prompt.md")).trim();
  const work = reviewDirectory + "/work-" + index;
  const codexHome = reviewDirectory + "/codex-" + index;
  const instructionsPath = reviewDirectory + "/instructions-" + index + ".md";
  yield* ensureDir(work);
  yield* ensureDir(codexHome);
  yield* writeTextFile(instructionsPath, instructions);
  const gatewayToken = crypto.randomUUID();
  let tried = false;
  let returned;
  let failure = "transport error";
  const server = createServer(
    respondWith(async (request) => {
      if (
        tried || request.method !== "POST" || request.url !== "/responses" ||
        request.headers.authorization !== "Bearer " + gatewayToken
      ) {
        return new Response(null, { status: 403 });
      }
      tried = true;
      try {
        const call = JSON.parse(await run(() => readLimited(request, 512 * 1024)));
        const messagesWith = (role, text) =>
          Array.isArray(call.input)
            ? call.input.filter((item) =>
              item.type === "message" && item.role === role &&
              item.content?.length === 1 && item.content[0].type === "input_text" &&
              item.content[0].text.trim() === text
            )
            : [];
        const instructionsItems = messagesWith("developer", instructions);
        const evidenceItems = messagesWith("user", evidence);
        if (
          call.model !== model || call.reasoning?.effort !== effort ||
          instructionsItems.length !== 1 || evidenceItems.length !== 1
        ) {
          return new Response(null, { status: 422 });
        }
        const upstream = await globalThis.fetch("https://api.openai.com/v1/responses", {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(40_000),
          headers: { authorization: "Bearer " + key, "content-type": "application/json" },
          body: JSON.stringify({
            model: call.model,
            reasoning: { effort: call.reasoning.effort },
            input: [...instructionsItems, ...evidenceItems],
            tools: [],
            tool_choice: "none",
            store: false,
            stream: false,
            max_output_tokens: 1600,
            text: { format: { type: "json_schema", name: "triage", strict: true, schema } },
          }),
        });
        failure = [401, 403].includes(upstream.status)
          ? "provider credential error"
          : upstream.ok
          ? "invalid provider response"
          : "provider error";
        if (
          !upstream.ok || !upstream.body ||
          !upstream.headers.get("content-type")?.includes("application/json")
        ) {
          return new Response(null, { status: 502 });
        }

        // Hold a bounded response until identity and output shape are confirmed.
        const stream = upstream.body.getReader();
        const decoder = new TextDecoder();
        let size = 0;
        let body = "";
        while (true) {
          const chunk = await stream.read();
          if (chunk.done) {
            body += decoder.decode();
            break;
          }
          size += chunk.value.length;
          if (size > 256 * 1024) {
            await stream.cancel();
            return new Response(null, { status: 502 });
          }
          body += decoder.decode(chunk.value, { stream: true });
        }
        const witness = JSON.parse(body);
        if (
          !matchesModel(witness?.model) || witness.status !== "completed" ||
          !Array.isArray(witness.output) ||
          witness.output.some((item) => !["reasoning", "message"].includes(item.type))
        ) {
          return new Response(null, { status: 502 });
        }
        const messages = witness.output.filter((item) => item.type === "message");
        if (messages.some((item) => item.content?.some((part) => part.type === "refusal"))) {
          failure = "provider refusal";
        }
        if (
          messages.length !== 1 || messages[0].role !== "assistant" ||
          messages[0].content?.length !== 1 || messages[0].content[0].type !== "output_text" ||
          typeof messages[0].content[0].text !== "string"
        ) {
          return new Response(null, { status: 502 });
        }
        returned = { text: messages[0].content[0].text, model: witness.model };
        const item = {
          type: "message",
          id: "msg_triage",
          role: "assistant",
          status: "completed",
          content: [{ type: "output_text", text: returned.text, annotations: [] }],
        };
        const response = { id: "resp_triage", model: returned.model };
        const events = [
          { type: "response.created", response },
          {
            type: "response.output_item.added",
            output_index: 0,
            item: { ...item, content: [], status: "in_progress" },
          },
          {
            type: "response.output_text.delta",
            item_id: item.id,
            output_index: 0,
            content_index: 0,
            delta: returned.text,
          },
          { type: "response.output_item.done", output_index: 0, item },
          { type: "response.completed", response: { ...response, output: [item] } },
        ];
        const eventStream = events.map((event) =>
          `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`
        ).join("");
        return new Response(eventStream, { headers: { "content-type": "text/event-stream" } });
      } catch {
        return new Response(null, { status: 502 });
      }
    }),
  );
  yield* ensure(() =>
    action((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
      return () => {};
    })
  );
  yield* action((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
    return () => server.off("error", reject);
  });

  const output = yield* capture(
    process.env.TRIAGE_CODEX_BIN || "codex",
    [
      "exec",
      "--ephemeral",
      "--ignore-user-config",
      "--ignore-rules",
      "--strict-config",
      "--skip-git-repo-check",
      "--sandbox",
      "read-only",
      "--json",
      "--model",
      model,
      "--disable",
      "shell_tool",
      "--disable",
      "view_image",
      "-c",
      'approval_policy="never"',
      "-c",
      'web_search="disabled"',
      "-c",
      'model_provider="triage"',
      "-c",
      'model_providers.triage.name="Triage"',
      "-c",
      'model_providers.triage.wire_api="responses"',
      "-c",
      'model_providers.triage.env_key="TRIAGE_GATEWAY_TOKEN"',
      "-c",
      `model_providers.triage.base_url="http://127.0.0.1:${server.address().port}"`,
      "-c",
      "model_providers.triage.request_max_retries=0",
      "-c",
      "model_providers.triage.stream_max_retries=0",
      "-c",
      `model_instructions_file=${JSON.stringify(instructionsPath)}`,
      "-c",
      `model_reasoning_effort="${effort}"`,
      "-",
    ],
    256 * 1024,
    {
      cwd: work,
      env: {
        CODEX_HOME: codexHome,
        TRIAGE_GATEWAY_TOKEN: gatewayToken,
        PATH: process.env.PATH ?? "/usr/bin:/bin",
      },
      input: evidence,
    },
  );
  if (!output || !returned) {
    return { failure: returned ? "transport error" : failure };
  }
  const replies = new TextDecoder().decode(output).trim().split("\n").map((line) => JSON.parse(line))
    .filter((event) => event.type === "item.completed" && event.item?.type === "agent_message");
  if (replies.length === 1 && replies[0].item.text === returned.text) {
    return returned;
  }
  return { failure: "transport error" };
}

function selectTextWait(candidate, text) {
  const timeouts = candidate.lines.flatMap((row) => {
    const prefix = candidate.scenario + ": wait failed: ";
    const diagnostic = row.text.trimStart();
    if (!diagnostic.startsWith(prefix) || row.text.length > 1400) {
      return [];
    }
    const match =
      /^Timed out waiting for ("(?:[^"\\]|\\.)*") in ([\w-]+)(?: at row \d+(?:, column \d+)?)?$/
        .exec(diagnostic.slice(prefix.length));
    if (!match) {
      return [];
    }
    try {
      const target = JSON.parse(match[1]);
      return target && target.length <= 240 ? [{ row, target, region: match[2] }] : [];
    } catch {
      return [];
    }
  });
  if (timeouts.length !== 1) {
    return { status: timeouts.length ? "ambiguous" : "missing" };
  }

  const rows = text?.split(/\r?\n/) ?? [];
  const start = candidate.anchor - 1;
  const opening = /^\s*<(Test|Scenario)\b([^<>]*)>\s*$/.exec(rows[start] ?? "");
  const title = opening?.[2].match(/(?:^|\s)(?:name|title)=(?:"([^"]*)"|'([^']*)')/);
  if ((title?.[1] ?? title?.[2]) !== candidate.scenario) {
    return { status: "missing" };
  }

  const { row, target, region } = timeouts[0];
  const matches = [];
  // WaitForText inherits its region from the nearest Region wrapper.
  const regions = ["viewport"];
  let end = start + 1;
  for (; end < rows.length; end++) {
    const line = rows[end].trim();
    if (line === `</${opening[1]}>`) {
      break;
    }
    if (/^<(?:Test|Scenario)\b|^\x60{3}|^~~~|<!--|-->/.test(line)) {
      return { status: "missing" };
    }
    const regionOpening = /^<ReplBench\.Region\s+name=(?:"([\w-]+)"|'([\w-]+)')\s*>$/.exec(line);
    if (regionOpening) {
      regions.push(regionOpening[1] ?? regionOpening[2]);
      continue;
    }
    if (line === "</ReplBench.Region>") {
      if (regions.length === 1) {
        return { status: "missing" };
      }
      regions.pop();
      continue;
    }
    if (line.includes("<ReplBench.Region") || line.includes("</ReplBench.Region>")) {
      return { status: "missing" };
    }
    if (regions.at(-1) !== region || !line.includes("<ReplBench.WaitForText")) {
      continue;
    }
    const tag = /^<ReplBench\.WaitForText\s+(.+?)\s*\/>$/.exec(line);
    if (!tag) {
      return { status: "ambiguous" };
    }
    const attrs = [
      ...tag[1].matchAll(/(?:^|\s+)([\w.-]+)=(?:"([^"]*)"|'([^']*)'|(\{[\w.]+\}))/g),
    ];
    const values = attrs.filter((match) => match[1] === "text");
    if (
      attrs.map((match) => match[0]).join("") !== tag[1] ||
      values.length !== 1 || (values[0][2] ?? values[0][3]) === undefined
    ) {
      return { status: "ambiguous" };
    }
    if (values.length === 1 && (values[0][2] ?? values[0][3]) === target) {
      const positive = attrs.every((match) =>
        match[1] !== "count" && (match[1] !== "present" || match[4] === "{true}")
      );
      matches.push({ index: end, positive });
    }
  }

  if (end === rows.length || regions.length !== 1 || !matches.length) {
    return { status: "missing" };
  }
  if (matches.length > 1) {
    return { status: "ambiguous" };
  }
  const match = matches[0];
  if (!match.positive || rows[match.index].length > 300) {
    return { status: "missing" };
  }
  const first = Math.max(start + 1, match.index - 2);
  return {
    status: "matched",
    target,
    region,
    log: [{ line: row.number, text: row.text }],
    assertionLine: match.index + 1,
    source: rows.slice(first, Math.min(end, match.index + 3))
      .map((line, i) => ({ line: first + i + 1, text: excerpt(line, 300) })),
  };
}

function literal(value) {
  return excerpt(value, 300).replace(/[^\p{L}\p{N} ]/gu, (char) => `&#${char.codePointAt(0)};`);
}

function* review(candidate, index, key) {
  if (!key) {
    return "Codex review unavailable: missing credential (OPENAI_API_KEY).";
  }
  const job = `https://github.com/${repo}/actions/runs/${source.run}/job/${candidate.job}`;
  const base = `https://github.com/${repo}/actions/runs/${source.run}`;
  const context = {
    job: candidate.job,
    attempt: candidate.attempt,
    sha: source.sha,
    step: excerpt(candidate.step, 180),
    scenario: excerpt(candidate.scenario, 240),
    path: candidate.path,
  };
  try {
    const text = candidate.path ? yield* scenarioSource(candidate.path) : undefined;
    const selected = selectTextWait(candidate, text);
    const exact = !candidate.benchLog && selected.status === "matched";
    const references = [];
    for (const row of candidate.lines.slice(0, 8)) {
      const { benchLog } = candidate;
      references.push({
        id: `diagnostic-${row.number}`,
        kind: "diagnostic",
        text: excerpt(row.text, 700),
        citation: benchLog
          ? `[${literal(benchLog.member)}, line ${row.number}](${base}/artifacts/${benchLog.id})`
          : `[Job ${candidate.job}, log line ${row.number}](${job})`,
      });
    }
    if (candidate.manifest) {
      const { manifest } = candidate;
      references.push({
        id: "manifest",
        kind: "manifest",
        text: excerpt(`Failed: ${manifest.name} at ${manifest.location}`, 400),
        citation: `[Bench manifest ${
          literal(manifest.member)
        }](${base}/artifacts/${manifest.id})`,
      });
    }
    const anchor = text?.split(/\r?\n/)[candidate.anchor - 1];
    if (anchor) {
      references.push({
        id: "scenario-location",
        kind: "source",
        text: excerpt(anchor, 300),
        citation:
          `[Scenario source line ${candidate.anchor}](https://github.com/${repo}/blob/${source.sha}/${candidate.path}#L${candidate.anchor})`,
      });
    }
    const evidence = JSON.stringify(
      exact
        ? {
          ...context,
          assertionLine: selected.assertionLine,
          log: selected.log,
          source: selected.source,
        }
        : {
          ...context,
          outcome: candidate.outcome,
          exactAssertion: selected.status === "matched" ? "unverified artifact" : selected.status,
          references: references.map(({ id, kind, text }) => ({ id, kind, text })),
        },
    );
    try {
      if ((yield* scanSecrets(evidence)).length || evidence.includes(key)) {
        return "Codex review skipped: evidence matched a credential rule.";
      }
    } catch {
      return "Codex review skipped: evidence could not be screened.";
    }
    const response = yield* timebox(
      48_000,
      () => askCodex(evidence, key, exact ? assertionSchema : fallbackSchema, index),
    );
    if (response.timeout) {
      return "Codex review unavailable: transport timeout.";
    }
    const judgment = response.value;
    if (judgment.failure) {
      return `Codex review unavailable: ${judgment.failure}.`;
    }
    const invalid = "Codex review unavailable: provider returned no validated diagnosis.";
    let result;
    try {
      result = JSON.parse(judgment.text);
    } catch {
      return invalid;
    }
    const heading =
      `Codex judgment (${judgment.model}, ${effort}) for attempt ${candidate.attempt}:`;
    if (!result || Object.keys(result).length !== 3) {
      return invalid;
    }
    function record(diagnosis, symptom, line, hypothesis = null) {
      // Store only the validated, bounded fields the issue publisher can render.
      judgments[index] = {
        attempt: candidate.attempt,
        job: candidate.job,
        model: judgment.model,
        effort,
        diagnosis,
        symptom: symptom === null ? null : excerpt(symptom, 240),
        line,
        hypothesis,
      };
    }
    if (exact) {
      if (
        !["text-wait-timeout", "insufficient-evidence"].includes(result.diagnosis) ||
        result.log !== selected.log[0].line || result.source !== selected.assertionLine
      ) {
        return invalid;
      }
      const diagnosis = result.diagnosis === "text-wait-timeout"
        ? `Timed out waiting for the literal text “${literal(selected.target)}” in the ${
          literal(selected.region)
        } region. The cause is undetermined.`
        : "The supplied evidence did not support a diagnosis.";
      record(
        result.diagnosis === "text-wait-timeout" ? "observed" : "insufficient",
        result.diagnosis === "text-wait-timeout"
          ? `Timed out waiting for “${selected.target}” in the ${selected.region} region`
          : null,
        result.log,
      );
      const scenario =
        `https://github.com/${repo}/blob/${source.sha}/${candidate.path}#L${result.source}`;
      return `${heading} ${diagnosis} [Job ${candidate.job}, log line ${result.log}](${job}) · [Scenario source line ${result.source}](${scenario}).`;
    }
    const reference = references.find((item) => item.id === result.reference);
    if (
      result.diagnosis === "insufficient-evidence" && result.hypothesis === null &&
      (result.reference === null || reference)
    ) {
      record("insufficient", null, null);
      return `${heading} Insufficient evidence to diagnose. ${
        reference?.citation ?? `[Job ${candidate.job}](${job})`
      }.`;
    }
    if (
      result.diagnosis !== "observed-symptom" || reference?.kind !== "diagnostic" ||
      ![null, "test behavior", "test harness", "runner or infrastructure"].includes(
        result.hypothesis,
      )
    ) {
      return invalid;
    }
    record(
      "observed",
      reference.text,
      candidate.benchLog ? null : Number(reference.id.slice("diagnostic-".length)),
      result.hypothesis,
    );
    const hypothesis = result.hypothesis === null
      ? "The cause is undetermined."
      : `Unconfirmed hypothesis: ${result.hypothesis}.`;
    return `${heading} Observed diagnostic: “${
      literal(reference.text)
    }” ${reference.citation}. ${hypothesis}`;
  } catch {
    return "Codex review unavailable: transport error.";
  }
}

const key = candidates.length ? process.env.OPENAI_API_KEY : undefined;
const dispositions = [];
if (candidates.length) {
  // Preserve completed judgments and the deterministic report when review stalls.
  yield* timebox(120_000, function* () {
    for (let offset = 0; offset < candidates.length; offset += 4) {
      yield* all(
        candidates.slice(offset, offset + 4).map(
          (candidate, index) =>
            (function* () {
              const slot = offset + index;
              dispositions[slot] =
                "Codex review unavailable: review deadline elapsed in progress.";
              dispositions[slot] = yield* review(candidate, slot, key);
            })(),
        ),
      );
    }
  });
}
for (let index = candidates.length - 1; index >= 0; index--) {
  const disposition = dispositions[index] ??
    "Codex review skipped: review deadline elapsed before this case started.";
  report.splice(candidates[index].reportIndex + 1, 0, "  - " + disposition);
}
```

```js eval
const reviewSettled = "Codex review dispositions recorded";
```

<Output />
