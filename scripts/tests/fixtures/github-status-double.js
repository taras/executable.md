import { each, ensure, main, sleep, suspend } from "effection";
import { fromReadable } from "@effectionx/node/stream";
import process from "node:process";
import { runtimeAssist } from "../../runtime-assist.js";

function stamp(row, clock) {
  if (!row || typeof row !== "object" || !("age" in row)) {
    return row;
  }
  const { age, ...fields } = row;
  const created = new Date((clock - age) * 1000).toISOString().replace(".000Z", "Z");
  const hour = created.slice(0, 13).replace(/[-T]/g, "");
  return { ...fields, created_at: created, context: fields.context.replace("{hour}", hour) };
}

// One scenario per child. Only the transport and the poll delay are doubles.
main(function* () {
  let input = "";
  for (const chunk of yield* each(fromReadable(process.stdin))) {
    input += chunk;
    yield* each.next();
  }
  const scenario = JSON.parse(input);
  let clock = scenario.clock;
  const { routes } = scenario;
  routes.rate_limit ??= [{ body: { resources: { core: { limit: 5000, remaining: 4990 } } } }];

  let pending;
  yield* ensure(() => {
    if (pending) {
      console.error(`request aborted: ${pending.aborted}`);
    }
  });

  function* request(url, { headers, redirect, signal }) {
    if (
      !url.startsWith("https://api.github.com/") ||
      redirect !== "error" ||
      headers.Authorization !== "Bearer job-token" ||
      signal.aborted
    ) {
      throw new Error("unexpected request");
    }
    const path = url.slice("https://api.github.com/".length);
    console.error(`GET ${path}`);
    const responses = routes[path];
    const response = responses.length > 1 ? responses.shift() : responses[0];
    if (response.cancel || response.stall) {
      pending = signal;
      if (response.cancel) {
        process.kill(process.pid, "SIGTERM");
        yield* suspend();
      }
      yield* sleep(response.stall * 1000);
    }

    const fields = new Headers({
      Date: new Date((response.date_at ?? clock) * 1000).toUTCString(),
      "X-Ratelimit-Limit": "5000",
      "X-Ratelimit-Remaining": "4990",
    });
    for (const [key, value] of Object.entries(response.headers ?? {})) {
      if (value === null) {
        fields.delete(key);
      } else {
        fields.set(key, value);
      }
    }
    const body = Array.isArray(response.body)
      ? response.body.map((row) => stamp(row, clock))
      : response.body;
    return new Response(response.raw ?? JSON.stringify(body), {
      headers: fields,
      status: response.status ?? 200,
    });
  }

  function* pause(ms) {
    console.error(`sleep ${ms / 1000}`);
    clock += ms / 1000;
    if (scenario.cancelPoll) {
      process.kill(process.pid, "SIGINT");
      yield* suspend();
    }
  }

  yield* runtimeAssist(request, pause);
});
