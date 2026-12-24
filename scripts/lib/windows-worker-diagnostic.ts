/** Temporary PR #1843 instrumentation, applied only to a separate test build. */
import { basename } from "node:path";

// Each replacement is pinned to the vendor closure; drift fails the diagnostic build.
function replace(source: string, before: string, after: string): string {
  if (source.split(before).length !== 2) {
    throw new Error("Windows diagnostic anchor missing or ambiguous");
  }
  return source.replace(before, after);
}

const RECORDER = `
import { appendFileSync as diagnosticAppend } from "node:fs";
const diagnosticKey = Symbol.for("executable.md:pr1843-diagnostic");
const diagnosticState = globalThis[diagnosticKey] ??= { start: performance.now(), sequence: 0, aliases: new WeakMap(), next: 0, requests: new WeakMap(), starts: new WeakMap(), pending: new Map() };
function diagnostic(event, owner, value = null) {
  const state = diagnosticState;
  const incomplete = event === "observation:incomplete-close";
  if (!process.env.XMD_WINDOWS_DIAGNOSTIC || (!incomplete && state.sequence > 4096)) return;
  if (owner && !state.aliases.has(owner)) state.aliases.set(owner, ++state.next);
  const sequence = ++state.sequence;
  if (owner && !state.starts.has(owner)) state.starts.set(owner, performance.now());
  try {
    // Synchronous persistence preserves the last observation on forced termination.
    // oxlint-disable-next-line local/no-sync-filesystem
    diagnosticAppend(process.env.XMD_WINDOWS_DIAGNOSTIC, JSON.stringify({ sequence, ms: Math.round(performance.now() - state.start), elapsed: owner ? Math.round(performance.now() - state.starts.get(owner)) : null, event: sequence === 4097 && !incomplete ? "truncated" : event, owner: owner ? state.aliases.get(owner) : null, value }) + "\\n");
  } catch {}
}
function diagnosticChild(kind, child, owner) {
  const spawn = () => diagnostic(kind + ":spawn", owner);
  const exit = (code) => diagnostic(kind + ":exit", owner, code);
  const error = () => diagnostic(kind + ":error", owner);
  const closed = new Promise(resolve => {
    child.once("close", code => {
      child.off("spawn", spawn);
      child.off("exit", exit);
      child.off("error", error);
      diagnostic(kind + ":close", owner, code);
      diagnosticState.pending.delete(child);
      resolve();
    });
  });
  diagnosticState.pending.set(child, closed);
  child.once("spawn", spawn);
  child.once("exit", exit);
  child.once("error", error);
}
function diagnosticWire(owner, direction, message) {
  const allowed = ["initialize", "session/new", "session/load", "session/resume", "session/prompt", "session/cancel"];
  let requests = diagnosticState.requests.get(owner);
  if (!requests) diagnosticState.requests.set(owner, requests = new Map());
  if (direction === "outbound" && allowed.includes(message.method)) {
    if (message.id !== undefined) requests.set(message.id, message.method);
    diagnostic("rpc:" + message.method + ":send", owner);
  } else if (direction === "inbound" && message.id !== undefined && requests.has(message.id)) {
    diagnostic("rpc:" + requests.get(message.id) + (message.error ? ":error" : ":response"), owner);
    requests.delete(message.id);
  }
}
`;

export function instrumentWindowsWorker(path: string, source: string): string {
  const file = basename(path);
  if (file === "bun-host.ts") {
    return (
      RECORDER +
      'import { ensure as diagnosticEnsure, until as diagnosticUntil } from "effection";\n' +
      replace(
        source,
        "await main(function* (args) {",
        `await main(function* (args) {
        // Registered first: product teardown finishes before observation joins, and main exits last.
        yield* diagnosticEnsure(function* () {
          const observed = globalThis[Symbol.for("executable.md:pr1843-diagnostic")];
          if (!observed?.pending.size) { return; }
          // One timer holds the event loop; child reference state is never changed.
          let timer;
          const expired = new Promise(resolve => { timer = setTimeout(() => resolve(true), 1000); });
          try {
            while (observed.pending.size) {
              const timedOut = yield* diagnosticUntil(Promise.race([
                Promise.all(observed.pending.values()).then(() => false), expired,
              ]));
              if (timedOut) {
                diagnostic("observation:incomplete-close", null, observed.pending.size);
                break;
              }
            }
          } finally {
            clearTimeout(timer);
          }
        });`,
      )
    );
  }
  if (file === "agent-registry-a37d3da6.js") {
    source = replace(
      source,
      "const timeoutMs = Math.max(1, Math.round(options.timeoutMs ?? 8e3));",
      `const diagnosticHelper = {}; diagnostic("helper:start", diagnosticHelper, process.env.PSModuleAnalysisCachePath !== undefined);\n\tconst timeoutMs = Math.max(1, Math.round(options.timeoutMs ?? 8e3)); diagnostic("helper:budget", diagnosticHelper, timeoutMs);`,
    );
    source = replace(
      source,
      "}, (error, stdout) => {",
      `}, (error, stdout) => { diagnostic(error ? "helper:error" : "helper:answer", diagnosticHelper, Buffer.byteLength(stdout ?? ""));`,
    );
    source = replace(
      source,
      "\t\ttimer = setTimeout(() => {",
      `\t\tdiagnosticChild("helper", child, diagnosticHelper);
    timer = setTimeout(() => {`,
    );
    source = replace(
      source,
      'const killed = child.kill("SIGKILL");',
      'const killed = child.kill("SIGKILL"); diagnostic("helper:timeout", diagnosticHelper, killed);',
    );
  } else if (file === "queue-owner-runtime-376e499c.js") {
    for (const [anchor, event] of [
      ["async start(authority, options) {", "launch:enter"],
      ["async spawnAgentProcess(plan, authority) {", "spawn:request"],
      ["async finishClose() {", "shutdown:enter"],
      ["async cleanupAgentProcess(child) {", "cleanup:enter"],
      ["endAgentStdin(child) {", "stdin:end"],
      ["async signalAgentAndDescendants(child, signal, waitMs, deadline) {", "signal"],
    ]) {
      source = replace(
        source,
        anchor,
        `${anchor} diagnostic(${JSON.stringify(event)}, this${event === "signal" ? ", signal" : ""});`,
      );
    }
    source = replace(
      source,
      "await waitForSpawn(spawnedChild);",
      `diagnostic("spawn:returned", this);
      diagnosticChild("worker", spawnedChild, this);
      await waitForSpawn(spawnedChild); diagnostic("spawn:ready", this);`,
    );
    source = replace(
      source,
      "onMessage: (direction, message) => {",
      "onMessage: (direction, message) => { diagnosticWire(this, direction, message);",
    );
    source = replace(
      source,
      "await this.retireNativeResources();",
      'await this.retireNativeResources(); diagnostic("shutdown:retired", this);',
    );
    source = replace(
      source,
      "this.agentDescendants.set(spawnedChild, new ProcessDescendants(spawnedChild));",
      `this.agentDescendants.set(spawnedChild, new ProcessDescendants(spawnedChild)); diagnostic("worker:tracker", this, diagnosticState.aliases.get(spawnedChild));`,
    );
  } else if (file === "lease-store-ae8fe9bc.js") {
    source = replace(
      source,
      "this.child = child;",
      'this.child = child; diagnostic("tracker:created", child);',
    );
    source = replace(
      source,
      "capture(timeoutMs = PROCESS_HELPER_TIMEOUT_MS) {",
      'capture(timeoutMs = PROCESS_HELPER_TIMEOUT_MS) { diagnostic(this.pending ? "capture:shared" : "capture:fresh", this.child, timeoutMs);',
    );
    source = replace(
      source,
      "async readSnapshot(timeoutMs) {",
      'async readSnapshot(timeoutMs) { diagnostic("snapshot:start", this.child);',
    );
    source = replace(
      source,
      "const table = await readProcessTable(timeoutMs, void 0, this.requiredSnapshotPids(rootWasRunning));",
      'const table = await readProcessTable(timeoutMs, void 0, this.requiredSnapshotPids(rootWasRunning)); diagnostic("snapshot:rows", this.child, table.size); diagnostic("snapshot:root", this.child, table.has(this.child.pid));',
    );
    source = replace(
      source,
      "this.recordSnapshotFailure(captureRootGroup);",
      'diagnostic("snapshot:failed", this.child); this.recordSnapshotFailure(captureRootGroup);',
    );
  } else if (file === "runtime.js") {
    source = replace(
      source,
      "async doctor() {\n\t\tconst report = await this.runProbe();",
      'async doctor() { diagnostic("availability:enter", this); const report = await this.runProbe(); diagnostic("availability:exit", this, report.ok);',
    );
  } else {
    return source;
  }
  return RECORDER + source;
}
