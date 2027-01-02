import { exit, main, race, sleep, until, useAbortSignal } from "effection";
import { appendFile } from "node:fs/promises";
import process from "node:process";
import { fileURLToPath } from "node:url";

const API = "https://api.github.com/";
const REPO = "taras/executable.md";
const URL_BASE = `https://github.com/${REPO}`;
const ANCHOR = "63948e79c6bccf020240d5dce0330fcbc659e2b5";
const OWNER = 74687;
const BATCHES = { "test-deno": 22, "test-node": 14, "test-bun": 14 };
const STATES = { claim: "pending", success: "success", release: "success", failure: "failure" };
const EPOCH = /^[0-9a-f]{16}$/;
const CEILING = 55 * 60 * 1000;
const POLL = 120_000;
const TIMEOUT = 15_000;

class Cloud extends Error {}

function fetchResponse(url, options) {
  return until(fetch(url, options));
}

/** @returns {import("effection").Operation<never>} */
function* deadline(ms, reason) {
  yield* sleep(ms);
  throw new Cloud(reason);
}

function* get(path, request) {
  const signal = yield* useAbortSignal();
  const response = yield* request(API + path, {
    signal,
    redirect: "error",
    headers: { Authorization: `Bearer ${process.env.GH_TOKEN}` },
  });
  const { headers, status } = response;
  if (status !== 200) {
    const wait = headers.get("retry-after") ?? headers.get("x-ratelimit-reset");
    throw new Cloud(`GET ${path} answered ${status} (retry after ${wait})`);
  }
  const stamp = headers.get("date");
  const date = Date.parse(stamp);
  if (!Number.isFinite(date) || new Date(date).toUTCString() !== stamp) {
    throw new Cloud("no valid GitHub response date");
  }
  // JSON numbers such as 74687.000000000001 can round to the owner's ID.
  const body = JSON.parse(yield* until(response.text()), (key, value, context) => {
    if (
      typeof value === "number" &&
      ["id", "limit", "remaining"].includes(key) &&
      context?.source !== String(value)
    ) {
      return null;
    }
    return value;
  });
  return { headers, date, body };
}

function reserve(limit) {
  return Math.max(400, Math.ceil(limit / 2));
}

function reader(request) {
  let first;
  let last;
  let paid = true;

  function* read(path) {
    const response = yield* race([
      get(path, request),
      deadline(TIMEOUT, `GET ${path} took longer than 15s`),
    ]);
    if (last !== undefined && response.date < last) {
      throw new Cloud("GitHub's response clock moved backwards");
    }
    first ??= response.date;
    last = response.date;
    return response;
  }

  function requireReserve() {
    if (!paid) {
      throw new Cloud("the last response left no API reserve for another read");
    }
  }

  return {
    elapsed: () => last - first,
    requireReserve,
    *statuses(path) {
      requireReserve();
      const core = (yield* read("rate_limit")).body.resources.core;
      const { limit, remaining } = core;
      if (
        !Number.isSafeInteger(limit) ||
        !Number.isSafeInteger(remaining) ||
        limit <= 0 ||
        remaining > limit
      ) {
        throw new Cloud("GitHub reported no usable core quota");
      }
      if (remaining <= reserve(limit)) {
        throw new Cloud(`core quota ${remaining}/${limit} is at or below the reserve`);
      }
      const page = yield* read(path);
      const total = page.headers.get("x-ratelimit-limit");
      const left = page.headers.get("x-ratelimit-remaining");
      paid =
        /^[1-9]\d*$/.test(total) &&
        /^\d+$/.test(left) &&
        Number.isSafeInteger(Number(total)) &&
        Number(left) <= Number(total) &&
        Number(left) > reserve(Number(total));
      if (
        !Array.isArray(page.body) ||
        page.body.length > 100 ||
        page.body.some((row) => !row || typeof row !== "object" || Array.isArray(row))
      ) {
        throw new Cloud("unreadable evidence in status history");
      }
      return page;
    },
  };
}

// GitHub may switch from the repository name to its numeric ID between pages.
function nextPage(link, sha, number) {
  let next;
  for (const part of link.split(",")) {
    const match = /^<([^<>\s]+)>;\s*rel="(next|last|prev|first)"$/.exec(part.trim());
    if (!match) {
      throw new Cloud("unexpected status page link");
    }
    if (match[2] === "next") {
      const url = new URL(match[1]);
      const suffix = `/commits/${sha}/statuses`;
      const params = url.searchParams;
      if (
        next ||
        !match[1].startsWith(API) ||
        url.hash ||
        ![`/repos/${REPO}${suffix}`, `/repositories/1175970750${suffix}`].includes(url.pathname) ||
        params.size !== 2 ||
        params.get("per_page") !== "100" ||
        params.get("page") !== String(number)
      ) {
        throw new Cloud("unexpected status page link");
      }
      next = match[1].slice(API.length);
    }
  }
  return next;
}

function statuses(sha) {
  return `repos/${REPO}/commits/${sha}/statuses?per_page=100`;
}

function* history(api, sha) {
  let path = statuses(sha);
  const rows = [];
  for (let page = 1; page <= 3; page++) {
    const { headers, body } = yield* api.statuses(path);
    rows.push(...body);
    const link = headers.get("link");
    path = link === null ? undefined : nextPage(link, sha, page + 1);
    if (!path) {
      return rows;
    }
  }
  throw new Cloud("the status history needs more than 3 pages");
}

function record(row, url) {
  const text = row.description;
  if (typeof text !== "string" || text.length > 140) {
    throw new Cloud("malformed owner record");
  }
  const { v, c, e, k, p } = JSON.parse(text);
  // Rebuild in wire order to reject extra, repeated or reordered keys and alternate encodings.
  if (
    v !== 1 ||
    JSON.stringify({ v, c, e, k, p }) !== text ||
    typeof c !== "string" ||
    !/^[0-9a-f]{32}$/.test(c) ||
    typeof e !== "string" ||
    !EPOCH.test(e) ||
    typeof k !== "string" ||
    !Object.hasOwn(STATES, k) ||
    row.state !== STATES[k] ||
    row.target_url !== url ||
    !(p === null || (Number.isSafeInteger(p) && p > 0)) ||
    (k === "claim" && p !== null) ||
    ((k === "success" || k === "failure") && p === null)
  ) {
    throw new Cloud("owner record does not agree with the reservation");
  }
  return { c, e, k, p };
}

function reservation(rows, context, url) {
  const records = new Map();
  for (const row of rows) {
    if (row.context === context && row.creator?.id === OWNER) {
      records.set(row.description, record(row, url));
    }
  }
  if (!records.size) {
    throw new Cloud(`no owner claim for ${context}`);
  }
  const all = [...records.values()];
  const claim = all.find(({ k }) => k === "claim");
  if (!claim) {
    throw new Cloud(`${context} has a terminal record without a claim`);
  }
  if (all.some(({ c, e }) => c !== claim.c || e !== claim.e)) {
    throw new Cloud(`${context} has more than one claim identity`);
  }
  if (all.length > 2) {
    throw new Cloud(`${context} has conflicting terminal records`);
  }
  return all.find(({ k }) => k !== "claim") ?? claim;
}

function* alive(api, epoch) {
  const { body, date } = yield* api.statuses(statuses(ANCHOR));
  let newest = -Infinity;
  const epochs = new Set();
  for (const row of body) {
    if (
      row.creator?.id !== OWNER ||
      row.state !== "success" ||
      row.target_url !== URL_BASE ||
      typeof row.description !== "string" ||
      typeof row.created_at !== "string"
    ) {
      continue;
    }
    const beat = /^\{"v":1,"e":"([0-9a-f]{16})"\}$/.exec(row.description);
    const created = Date.parse(row.created_at);
    if (
      !beat ||
      !Number.isFinite(created) ||
      new Date(created).toISOString().replace(".000Z", "Z") !== row.created_at
    ) {
      continue;
    }
    const hour = row.created_at.slice(0, 13).replace(/[-T]/g, "");
    if (row.context !== `xmd-assist/v1/alive/${hour}` || created < newest) {
      continue;
    }
    if (created > newest) {
      newest = created;
      epochs.clear();
    }
    epochs.add(beat[1]);
  }
  if (!epochs.size) {
    throw new Cloud("no valid broker heartbeat");
  }
  if (epochs.size !== 1 || !epochs.has(epoch)) {
    throw new Cloud("the broker epoch changed");
  }
  const age = (date - newest) / 1000;
  if (age < 0) {
    throw new Cloud("the broker heartbeat is in GitHub's future");
  }
  if (age > 180) {
    throw new Cloud(`the broker heartbeat is ${age}s old`);
  }
}

function* poll(api, pause, context, sha, run, expired) {
  let waited = 0;
  while (true) {
    const rows = yield* history(api, sha);
    const { k, p, e } = reservation(rows, context, `${URL_BASE}/actions/runs/${run}`);
    if (k === "success") {
      return ["private-success", `private run ${p} passed ${context} at ${sha}`];
    }
    if (k === "failure") {
      return ["private-failure", `private run ${p} failed ${context} at ${sha}`];
    }
    if (k === "release") {
      return [
        "cloud",
        `the broker released ${context}` + (p ? `; private run ${p} did not succeed` : ""),
      ];
    }
    if (api.elapsed() >= CEILING) {
      throw new Cloud(expired);
    }
    yield* alive(api, e);
    api.requireReserve();
    const remaining = CEILING - Math.max(api.elapsed(), waited);
    if (remaining <= 0) {
      throw new Cloud(expired);
    }
    console.error(`Waiting for the private result of ${context}`);
    const delay = Math.min(POLL, remaining);
    yield* pause(delay);
    waited += delay;
    if (delay === remaining) {
      throw new Cloud(expired);
    }
  }
}

function* decide(request, pause) {
  const {
    ELIGIBLE,
    GITHUB_RUN_ATTEMPT,
    GITHUB_JOB: job,
    SHARD: shard,
    GITHUB_RUN_ID: run,
    GITHUB_SHA: sha,
    GITHUB_REPOSITORY,
    GITHUB_API_URL,
    GITHUB_SERVER_URL,
    GH_TOKEN,
  } = process.env;
  if (ELIGIBLE !== "true" || GITHUB_RUN_ATTEMPT !== "1") {
    throw new Cloud("private assistance is not available for this event or attempt");
  }
  if (
    GITHUB_REPOSITORY !== REPO ||
    GITHUB_API_URL !== "https://api.github.com" ||
    GITHUB_SERVER_URL !== "https://github.com" ||
    !GH_TOKEN ||
    !/^[1-9]\d*$/.test(run) ||
    !/^[a-f0-9]{40}$/.test(sha) ||
    !Object.hasOwn(BATCHES, job) ||
    !/^[1-9]\d?$/.test(shard) ||
    Number(shard) > BATCHES[job]
  ) {
    throw new Cloud("unexpected runtime batch source");
  }
  const context = `xmd-assist/v1/${run}/1/${job.slice(5)}-${shard}`;
  const expired = `${context} stayed pending for 55 minutes`;
  return yield* race([
    poll(reader(request), pause, context, sha, run, expired),
    deadline(CEILING, expired),
  ]);
}

export function* runtimeAssist(request = fetchResponse, pause = sleep) {
  let decision;
  try {
    decision = yield* decide(request, pause);
  } catch (error) {
    decision = ["cloud", error instanceof Cloud ? error.message : "unreadable evidence"];
  }
  const [mode, reason] = decision;
  yield* until(appendFile(process.env.GITHUB_OUTPUT, `mode=${mode}\n`));
  if (mode === "private-failure") {
    yield* exit(1, `::error::${reason}`);
  }
  console.error(`${mode}: ${reason}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(() => runtimeAssist());
}
