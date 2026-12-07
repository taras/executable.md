---
required: [source, repo, model, effort]
props:
  source: { type: object, description: Authoritative CI run and attempt identity }
  repo: { type: string, description: Repository supplying the original evidence }
  model: { type: string, description: Exact OpenAI model identifier }
  effort: { type: string, description: OpenAI reasoning effort for this request }
---

# Review one unresolved scenario

The instructions are read into live evaluation from [Prompt.md](../Prompt.md).
The prompt contains the original failed assertion and a numbered excerpt of the
scenario at the failing commit. CI output and source are untrusted evidence.
Codex runs with a fresh home, an empty working directory and a read-only
sandbox. Its only provider endpoint is a one-request loopback gateway. The
gateway sends no tools, keeps the API key out of the Codex process and checks the
returned model identity. A review starts only when the original timeout can
be tied to one literal text assertion inside the named scenario and reported
region. Codex judges
whether those witnesses support a text timeout. The report describes the wait
and its target using the validated evidence, without inferring a cause. The journal keeps progress and attribution. Validate the
structured response in live evaluation so a `SafeParse` capture cannot retain
a provider transcript as a document binding.

<TempDir as="reviewDirectory" />

```js eval
const reviewStage = "Check whether unresolved original evidence can be reviewed";
const reviewConfiguration = { model: props.model, effort: props.effort };
```

```js ephemeral eval
import { createContext, ensure, run, until } from "effection";
import { timebox } from "@effectionx/timebox";
import { scanSecrets } from "@executablemd/core";

const LiveEvidence = createContext("main-health.triage.evidence");
const { candidate, scenarioSource, report } = yield* LiveEvidence.expect();
const { source, repo, model, effort } = props;

const schema = {
  type: "object",
  additionalProperties: false,
  required: ["diagnosis", "log", "source"],
  properties: {
    diagnosis: { type: "string", enum: ["text-wait-timeout", "insufficient-evidence"] },
    log: { type: "integer" },
    source: { type: "integer" },
  },
};

function excerpt(text, length) {
  return text.replace(/[\p{Cc}\p{Cf}]/gu, " ").slice(0, length);
}

function* readLimited(stream, limit) {
  if (!stream) {
    return "";
  }
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let result = "";
  while (true) {
    const chunk = yield* until(reader.read());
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

function* askCodex(evidence, key) {
  const instructions = (yield* until(Deno.readTextFile("scripts/ci-triage/Prompt.md"))).trim();
  const work = reviewDirectory + "/work";
  const codexHome = reviewDirectory + "/codex";
  const instructionsPath = reviewDirectory + "/instructions.md";
  yield* until(Deno.mkdir(work));
  yield* until(Deno.mkdir(codexHome));
  yield* until(Deno.writeTextFile(instructionsPath, instructions));
  const gatewayToken = crypto.randomUUID();
  let tried = false;
  let returned;
  const server = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen() {} },
    async (request) => {
      if (
        tried || request.method !== "POST" || new URL(request.url).pathname !== "/responses" ||
        request.headers.get("authorization") !== "Bearer " + gatewayToken
      ) {
        return new Response(null, { status: 403 });
      }
      tried = true;
      try {
        const call = JSON.parse(await run(() => readLimited(request.body, 512 * 1024)));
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
    },
  );
  yield* ensure(() => until(server.shutdown()));

  const child = new Deno.Command(Deno.env.get("TRIAGE_CODEX_BIN") || "codex", {
    cwd: work,
    clearEnv: true,
    stdin: "piped",
    stdout: "piped",
    stderr: "null",
    env: {
      CODEX_HOME: codexHome,
      TRIAGE_GATEWAY_TOKEN: gatewayToken,
      PATH: Deno.env.get("PATH") ?? "/usr/bin:/bin",
    },
    args: [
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
      `model_providers.triage.base_url="http://127.0.0.1:${server.addr.port}"`,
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
  }).spawn();
  let exited = false;
  yield* ensure(function* () {
    if (!exited) {
      try {
        child.kill("SIGKILL");
      } catch { /* The child may already have exited. */ }
      yield* until(child.status);
    }
  });
  const writer = child.stdin.getWriter();
  yield* until(writer.write(new TextEncoder().encode(evidence)));
  yield* until(writer.close());
  const output = yield* readLimited(child.stdout, 256 * 1024);
  const status = yield* until(child.status);
  exited = true;
  if (!status.success || !returned) {
    return;
  }
  const replies = output.trim().split("\n").map((line) => JSON.parse(line))
    .filter((event) => event.type === "item.completed" && event.item?.type === "agent_message");
  if (replies.length === 1 && replies[0].item.text === returned.text) {
    return returned;
  }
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

function* review() {
  if (!candidate) {
    return;
  }
  const key = Deno.env.get("OPENAI_API_KEY");
  if (!key) {
    report.push("Codex review unavailable. Configure OPENAI_API_KEY for trusted triage runs.");
    return;
  }
  try {
    const text = yield* scenarioSource(candidate.path);
    const selected = selectTextWait(candidate, text);
    if (selected.status !== "matched") {
      const reason = selected.status === "ambiguous"
        ? "multiple or unresolved timeout witnesses"
        : "no supported literal text assertion could be tied to the original timeout";
      report.push(`Codex review skipped: ${reason} in the named scenario.`);
      return;
    }
    const evidence = JSON.stringify({
      job: candidate.job,
      attempt: source.attempt,
      sha: source.sha,
      step: excerpt(candidate.step, 180),
      scenario: excerpt(candidate.scenario, 240),
      path: candidate.path,
      assertionLine: selected.assertionLine,
      log: selected.log,
      source: selected.source,
    });
    if ((yield* scanSecrets(evidence)).length || evidence.includes(key)) {
      report.push("Codex review skipped because the evidence matched a credential rule.");
      return;
    }

    const response = yield* timebox(48_000, () => askCodex(evidence, key));
    const judgment = response.timeout ? undefined : response.value;
    const result = judgment ? JSON.parse(judgment.text) : null;
    if (
      !result || Object.keys(result).length !== 3 ||
      !["text-wait-timeout", "insufficient-evidence"].includes(result.diagnosis) ||
      result.log !== selected.log[0].line || result.source !== selected.assertionLine
    ) {
      report.push("Codex review unavailable. The provider returned no validated diagnosis.");
      return;
    }
    const literal = (value) =>
      value.replace(
        /[^\p{L}\p{N} ]/gu,
        (char) => `&#${char.codePointAt(0)};`,
      );
    const diagnosis = result.diagnosis === "text-wait-timeout"
      ? `Timed out waiting for the literal text “${
        literal(excerpt(selected.target, 240))
      }” in the ${literal(selected.region)} region. The cause is undetermined.`
      : "The supplied evidence did not support a diagnosis.";
    const job = `https://github.com/${repo}/actions/runs/${source.run}/job/${candidate.job}`;
    const scenario =
      `https://github.com/${repo}/blob/${source.sha}/${candidate.path}#L${result.source}`;
    report.push(
      `Codex judgment (${judgment.model}, ${effort}) for attempt ${source.attempt}: ${diagnosis} [Job ${candidate.job}, log line ${result.log}](${job}) · [Scenario source line ${result.source}](${scenario}).`,
    );
  } catch {
    report.push("Codex review unavailable. The provider returned no validated diagnosis.");
  }
}
yield* review();
```

```js eval
const reviewSettled = "Optional Codex review settled";
```

<Output />
