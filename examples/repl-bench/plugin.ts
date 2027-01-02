import { ensureDir, exists, writeTextFile } from "@effectionx/fs";
import { Stdio } from "@effectionx/process";
import {
  capture,
  content,
  hasCapture,
  hasBinding,
  registerComponents,
  type ComponentRegistration,
  type FunctionComponent,
  type PropsSchema,
} from "@executablemd/core";
import { Plugin } from "@executablemd/core/api";
import { command as xmdCommand, cwd, parseDuration, realpath } from "@executablemd/runtime";
import { Test } from "@executablemd/testing";
import { createContext, ensure, race, sleep, until, type Operation, type Yielded } from "effection";
import { randomUUID } from "node:crypto";
import { basename, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { MessageReference } from "../../packages/cli/src/sidekick-acp/protocol.ts";
import { MarkdownCapture } from "../../packages/cli/src/test-diagnostics.ts";
import { snapshotChild } from "./lib/child-capture.ts";
import { useTempDirectory } from "../../scripts/lib/temp-directory.ts";
import {
  composerReading,
  defaultSize,
  exitResult,
  point,
  region,
  screenshotName,
  size,
  type Command,
  type Region,
  type Size,
} from "./lib/protocol.ts";
import { wheelSteps } from "./lib/wheel-pattern.ts";
import {
  assertPinnedWorktree,
  peerRun,
  prepareRun,
  root,
  sourceRun,
  sourceRuntime,
  type PreparedBuild,
} from "./lib/run.ts";
import { observeEntry, entryStatuses } from "./lib/entry.ts";
import { requestFile, readProviderRequests } from "./lib/provider-requests.ts";
import { attachSidekick } from "./lib/sidekick.ts";
import { readSidekickMessages } from "./lib/sidekick-messages.ts";
import { pairedTypingTables } from "./lib/typing-latency-report.ts";
import { measurePairedTyping } from "./lib/typing-latency-run.ts";
import { connectDriver } from "./lib/driver-client.ts";

type Execute = (command: Command) => Operation<unknown>;

function createTerminal(initial: Size, entryHome?: string) {
  let dimensions = initial;
  let active: { dispatch?: Execute } | undefined;
  function requireLaunch(): Execute {
    if (active?.dispatch === undefined) {
      throw new Error("This terminal action needs an active <XMD.Repl> launch");
    }
    return active.dispatch;
  }
  return {
    entryHome,
    resumes: new WeakMap<object, Resume & { dimensions: Size }>(),
    get dimensions() {
      return dimensions;
    },
    *claim() {
      if (active !== undefined) {
        throw new Error("This <Terminal> already has an active <XMD.Repl> launch");
      }
      const launch: { dispatch?: Execute } = {};
      active = launch;
      // The launch registers its driver cleanup after this reservation.
      yield* ensure(() => {
        active = undefined;
      });
      return launch;
    },
    requireLaunch,
    *execute(command: Command): Operation<unknown> {
      const result =
        active === undefined && command.action === "resize"
          ? null
          : yield* requireLaunch()(command);
      if (command.action === "resize") {
        dimensions = { columns: command.columns, rows: command.rows };
      }
      return result;
    },
  };
}

const TerminalContext = createContext<ReturnType<typeof createTerminal>>("xmd.repl-bench.terminal");
const ProviderRequests = createContext<
  ((includeSetup: boolean, method?: string) => ReturnType<typeof readProviderRequests>) | undefined
>("xmd.repl-bench.provider-requests", undefined);
const PrepareProviderRequests = createContext<
  ((home: string, resumed: boolean, controlled: boolean) => Operation<void>) | undefined
>("xmd.repl-bench.prepare-provider-requests", undefined);

const RecordProviderRequests: FunctionComponent = function* (_, invocation) {
  if (!invocation.hasContent()) {
    throw new Error("Use a paired <ReplBench.SidekickProvider.Record>");
  }
  yield* PrepareProviderRequests.set(function* (home, resumed, controlled) {
    if (!controlled) {
      throw new Error(
        "ReplBench.SidekickProvider.Record requires a Bench scenario or bench-session-peer.",
      );
    }
    const path = join(home, requestFile);
    if (resumed) {
      if (!(yield* exists(path))) {
        throw new Error(
          "This resumed launch has no request history for the original conversation.",
        );
      }
    } else {
      yield* ensureDir(home);
      yield* writeTextFile(path, "");
    }
    yield* ProviderRequests.set((includeSetup, method) =>
      readProviderRequests(path, includeSetup, method),
    );
  });
  return yield* content();
};

const LaunchRevision = createContext<string | null>("xmd.repl-bench.launch-revision");
const EntryBench = createContext("xmd.repl-bench.entry", false);
const buildProps = z.object({
  checkout: z.string().min(1),
  expectedRevision: z
    .string()
    .regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)
    .optional(),
});
const Build = createContext<PreparedBuild>("xmd.repl-bench.build");
const RegionContext = createContext<Region | undefined>("xmd.repl-bench.region", undefined);
const RegionFocus = createContext<boolean | undefined>("xmd.repl-bench.region-focus", undefined);
const WaitTimeout = createContext<number | undefined>("xmd.repl-bench.wait-timeout", undefined);
const Sidekick = createContext<Yielded<ReturnType<typeof attachSidekick>> | undefined>(
  "xmd.repl-bench.sidekick",
  undefined,
);
const LaunchMessages = createContext<(() => Operation<string[]>) | undefined>(
  "xmd.repl-bench.launch-messages",
  undefined,
);

interface Resume {
  location: string;
  home: string;
}
const Resumes =
  createContext<WeakMap<object, Resume & { dimensions: Size }>>("xmd.repl-bench.resumes");
const closed = { exitCode: null, location: null, resume: null };
const wait = z.object({
  text: z.string().min(1),
  timeout: z.string().optional(),
  at: point.optional(),
  row: z.int().nonnegative().optional(),
  column: z.int().nonnegative().optional(),
  count: z.int().nonnegative().optional(),
  present: z.boolean().optional(),
  bold: z.boolean().optional(),
  focused: z.boolean().optional(),
  endOfLine: z.boolean().optional(),
});
const bench = size.partial().extend({
  expectExit: z.boolean().default(false),
  waitTimeout: z.string().optional(),
  noColor: z.boolean().default(false),
  scenario: z.string().min(1).optional(),
  "sidekick-agent": z.string().min(1).optional(),
  "sidekick-loop": z.string().min(1).optional(),
  entryPermissionFixture: z.boolean().default(false),
  entryBenchFixture: z.boolean().default(false),
  include: z.array(z.string().min(1)).default([]),
  mount: z.array(z.string().min(1)).default([]),
  plugins: z.array(z.string().min(1)).default([]),
  mounted: z.boolean().default(false),
  todoRefresh: z.literal("startup-only").optional(),
  draft: z.object({ lines: z.int().positive() }).optional(),
  history: z.object({ rounds: z.int().positive(), linesPerRound: z.int().positive() }).optional(),
  allowAbsolute: z.boolean().default(false),
});

const Terminal: FunctionComponent = function* (props, invocation) {
  if (!invocation.hasContent()) {
    throw new Error("Use a paired <Terminal>");
  }
  const test = yield* Test.operations.testScope;
  if (test === undefined && !(yield* EntryBench.expect())) {
    throw new Error("<Terminal> needs an enclosing <Test> or a development REPL entry");
  }
  const initial = size.parse(props);
  const home = test === undefined ? yield* useTempDirectory("xmd-repl-terminal-") : undefined;
  yield* TerminalContext.set(createTerminal(initial, home));
  yield* Sidekick.set(undefined);
  yield* RegionContext.set(undefined);
  yield* WaitTimeout.set(undefined);
  return yield* content();
};

const XmdBuild: FunctionComponent = function* (props, invocation) {
  if (!invocation.hasContent()) {
    throw new Error("Use a paired <XMD.Build>");
  }
  const { checkout, expectedRevision } = buildProps.parse(props);
  yield* Build.set({
    checkout: resolve(yield* cwd(), checkout),
    expectedRevision,
    runtime: yield* sourceRuntime(),
  });
  return yield* content();
};

const sha = z.string().regex(/^[a-f0-9]{40}$/);
const typingProps = z.object({
  baseline: z.string().min(1),
  candidate: z.string().min(1),
  baselineRevision: sha,
  candidateRevision: sha,
  report: z.string().min(1),
});

// Runs only the fixed benchmark in two worktrees pinned to the SHAs the document names.
const TypingLatency: FunctionComponent = function* (props) {
  if ((yield* Test.operations.testScope) === undefined && !(yield* EntryBench.expect())) {
    throw new Error(
      "<ReplBench.TypingLatency> needs an enclosing <Test> or a development REPL entry",
    );
  }
  const wanted = typingProps.parse(props);
  const directory = yield* cwd();
  const reportPath = resolve(directory, wanted.report);
  const report = yield* measurePairedTyping(
    { checkout: resolve(directory, wanted.baseline), revision: wanted.baselineRevision },
    { checkout: resolve(directory, wanted.candidate), revision: wanted.candidateRevision },
    reportPath,
  );
  return (yield* hasBinding())
    ? report
    : [...pairedTypingTables(report), `Run records are linked from ${reportPath}`].join("\n");
};

function* mountedRepl(
  wanted: z.infer<typeof bench>,
  enclosing: ReturnType<typeof createTerminal> | undefined,
  waitTimeout: number | undefined,
) {
  if (
    (yield* PrepareProviderRequests.get()) !== undefined ||
    wanted.expectExit ||
    wanted.noColor ||
    wanted.scenario !== undefined ||
    wanted["sidekick-agent"] !== undefined ||
    wanted.entryPermissionFixture ||
    wanted.entryBenchFixture ||
    wanted.include.length > 0 ||
    wanted.mount.length > 0 ||
    wanted.plugins.length > 0 ||
    wanted.allowAbsolute ||
    (yield* Build.get()) !== undefined
  ) {
    throw new Error(
      "A mounted <XMD.Repl> takes dimensions, waitTimeout, history, draft and todoRefresh, and runs the current build.",
    );
  }
  const terminal =
    enclosing ??
    createTerminal({
      columns: wanted.columns ?? defaultSize.columns,
      rows: wanted.rows ?? defaultSize.rows,
    });
  const active = yield* terminal.claim();
  const { connectMounted } = yield* until(import("./lib/driver-mounted.ts"));
  active.dispatch = yield* connectMounted({
    ...terminal.dimensions,
    history: wanted.history,
    draft: wanted.draft,
    todoRefresh: wanted.todoRefresh,
  });
  yield* ensure(() => {
    delete active.dispatch;
  });
  yield* Sidekick.set(undefined);
  yield* TerminalContext.set(terminal);
  yield* LaunchMessages.set(undefined);
  yield* LaunchRevision.set(null);
  yield* RegionContext.set(undefined);
  yield* WaitTimeout.set(waitTimeout);
  const rendered = yield* content();
  return (yield* hasBinding()) ? closed : rendered;
}

const XmdRepl: FunctionComponent = function* (props, invocation) {
  if (!invocation.hasContent()) {
    throw new Error("Use a paired <XMD.Repl>");
  }
  const wanted = bench.parse(props);
  const test = yield* Test.operations.testScope;
  if (wanted.todoRefresh !== undefined && (test === undefined || !wanted.mounted)) {
    throw new Error("todoRefresh is supported only on mounted <XMD.Repl> inside <Test>");
  }
  if (test === undefined && !(yield* EntryBench.expect())) {
    throw new Error("<XMD.Repl> needs an enclosing <Test> or a development REPL entry");
  }
  const directory = yield* cwd();
  const build = yield* Build.get();
  if (
    test === undefined &&
    ((yield* PrepareProviderRequests.get()) !== undefined ||
      wanted.entryBenchFixture ||
      wanted.entryPermissionFixture ||
      wanted.scenario !== undefined ||
      wanted.include.length > 0 ||
      wanted.mount.length > 0 ||
      wanted.plugins.length > 0 ||
      wanted.mounted ||
      wanted.allowAbsolute)
  ) {
    throw new Error("Use scripted REPL fixtures and launch overrides inside <Test>");
  }
  const sidekickAgent = wanted["sidekick-agent"];
  if (wanted.scenario !== undefined && sidekickAgent !== undefined) {
    throw new Error("Choose either sidekick-agent or scenario for <XMD.Repl>.");
  }
  const scripted =
    sidekickAgent !== undefined &&
    extname(sidekickAgent) === ".md" &&
    (sidekickAgent.includes("/") || sidekickAgent.includes(sep));
  const enclosing = yield* TerminalContext.get();
  if (enclosing !== undefined && (wanted.columns !== undefined || wanted.rows !== undefined)) {
    throw new Error("Set viewport dimensions on the enclosing <Terminal>");
  }
  const waitTimeout =
    wanted.waitTimeout === undefined
      ? undefined
      : parseDuration(wanted.waitTimeout, "<XMD.Repl waitTimeout>");
  if (wanted.mounted) {
    return yield* mountedRepl(wanted, enclosing, waitTimeout);
  }
  const reservation = enclosing === undefined ? undefined : yield* enclosing.claim();
  const captured = (yield* hasCapture("resume")) ? yield* capture("resume") : undefined;
  const allocateTestHome = function* () {
    const resumes = (yield* Resumes.get()) ?? (yield* Resumes.set(new WeakMap()));
    return {
      resumes,
      home: captured === undefined ? yield* useTempDirectory("xmd-repl-test-") : undefined,
    };
  };
  const allocation = test === undefined ? undefined : yield* test.eval(allocateTestHome);
  if (allocation !== undefined && !allocation.ok) {
    throw allocation.error;
  }
  const resumes = allocation?.value.resumes ?? enclosing?.resumes;
  const resume =
    typeof captured === "object" && captured !== null ? resumes?.get(captured) : undefined;
  if (captured !== undefined && resume === undefined) {
    throw new Error("resume must come from a clean <XMD.Repl> exit in this test or <Terminal>");
  }
  let home = allocation?.value.home;
  if (test === undefined && resume === undefined) {
    home =
      enclosing?.entryHome === undefined
        ? yield* useTempDirectory("xmd-repl-entry-")
        : join(enclosing.entryHome, randomUUID());
  }
  const terminal =
    enclosing ??
    createTerminal({
      columns: wanted.columns ?? resume?.dimensions.columns ?? defaultSize.columns,
      rows: wanted.rows ?? resume?.dimensions.rows ?? defaultSize.rows,
    });
  const active = reservation ?? (yield* terminal.claim());
  const args = wanted.entryPermissionFixture
    ? [
        "--approve-reads",
        "--plugin",
        fileURLToPath(new URL("./lib/wheel-permission.ts", import.meta.url)),
      ]
    : ["--deny-all"];
  if (wanted.entryBenchFixture) {
    if (test === undefined || wanted.scenario === undefined) {
      throw new Error("The ReplBench entry fixture needs a scripted <Test>");
    }
    args.push("--plugin", fileURLToPath(import.meta.url));
  }
  if (resume !== undefined) {
    args.unshift(resume.location);
  }
  for (const path of wanted.include) {
    args.push(`--include=${path}`);
  }
  for (const pair of wanted.mount) {
    args.push(`--mount=${pair}`);
  }
  for (const path of wanted.plugins) {
    args.push("--plugin", resolve(directory, path));
  }
  if (wanted.allowAbsolute) {
    args.push("--allow-absolute");
  }
  const scenario = wanted.scenario === undefined ? undefined : resolve(directory, wanted.scenario);
  let attachment: string | undefined;
  const sessionPeer = sidekickAgent === "bench-session-peer";
  if (sidekickAgent !== undefined) {
    if (sessionPeer) {
      args.push("--plugin", fileURLToPath(new URL("./lib/scripted-sidekick.ts", import.meta.url)));
    }
    args.push("--sidekick-agent", sidekickAgent);
  }
  if (wanted["sidekick-loop"] !== undefined) {
    args.push("--sidekick-loop", wanted["sidekick-loop"]);
  }
  if (scenario !== undefined || scripted) {
    if (resume !== undefined || home === undefined) {
      throw new Error("A scripted Sidekick requires a fresh REPL.");
    }
    yield* ensureDir(home);
    const canonicalHome = yield* realpath(home);
    if (canonicalHome === undefined) {
      throw new Error("The scripted Sidekick's private home is missing.");
    }
    attachment = join(canonicalHome, "sidekick.json");
    args.push("--sidekick-acp", attachment);
    if (scenario !== undefined) {
      args.push(
        "--plugin",
        fileURLToPath(new URL("./lib/scripted-sidekick.ts", import.meta.url)),
        "--sidekick-agent",
        "scripted",
      );
    }
  }
  const implementation =
    build === undefined ? { command: yield* xmdCommand(["repl", ...args]) } : { build };
  const { launch, revision } = yield* prepareRun(directory, terminal.dimensions, args, {
    home: resume?.home ?? home,
    scenario,
    attachment,
    noColor: wanted.noColor,
    ...implementation,
  });
  yield* Stdio.around(
    {
      // deno-lint-ignore require-yield
      *stdout() {
        return;
      },
    },
    { at: "min" },
  );
  if (
    scenario !== undefined &&
    allocation?.value.home === launch.home &&
    !wanted.entryBenchFixture &&
    !wanted.entryPermissionFixture &&
    wanted.plugins.length === 0
  ) {
    const capture = yield* MarkdownCapture.get();
    if (capture !== undefined) {
      const snapshot = capture.register({ scenario, launchId: basename(launch.directory) });
      yield* ensure(function* () {
        try {
          snapshot.files = yield* snapshotChild(launch, snapshot.report);
        } catch (error) {
          snapshot.report(error);
        }
      });
    }
  }
  const prepareRequests = yield* PrepareProviderRequests.get();
  if (prepareRequests) {
    yield* prepareRequests(
      launch.home,
      resume !== undefined,
      scenario !== undefined || sessionPeer,
    );
  } else if (sessionPeer) {
    throw new Error("Use bench-session-peer inside <ReplBench.SidekickProvider.Record>.");
  }
  const { dispatch, close } = yield* connectDriver(launch);
  yield* dispatch({ action: "ready" });
  let sidekick: Yielded<ReturnType<typeof attachSidekick>> | undefined;
  if (attachment !== undefined) {
    sidekick = yield* attachSidekick(attachment, launch.directory);
  }
  active.dispatch = dispatch;
  yield* ensure(() => {
    delete active.dispatch;
  });
  yield* Sidekick.set(sidekick);
  yield* TerminalContext.set(terminal);
  yield* LaunchMessages.set(() => readSidekickMessages(launch.home, resume?.location));
  yield* LaunchRevision.set(revision);
  yield* RegionContext.set(undefined);
  yield* WaitTimeout.set(waitTimeout);
  const rendered = yield* content();
  const bind = yield* hasBinding();
  const exit = wanted.expectExit
    ? exitResult.parse(yield* dispatch({ action: "exit" }))
    : undefined;
  if (build?.expectedRevision !== undefined && launch.worktree !== undefined) {
    const { code, signal } = yield* close();
    if (code !== 0) {
      throw new Error(`Driver exited (${code ?? signal}). Evidence: ${launch.directory}`);
    }
    yield* assertPinnedWorktree(launch.worktree, build.expectedRevision);
  }
  if (exit === undefined) {
    return bind ? closed : rendered;
  }
  const reference =
    resumes !== undefined && exit.exitCode === 0 && exit.location !== null
      ? Object.freeze({ location: exit.location, home: launch.home })
      : null;
  if (reference !== null) {
    resumes?.set(reference, { ...reference, dimensions: terminal.dimensions });
  }
  return bind ? { ...exit, resume: reference } : rendered;
};

function* scriptedSidekick() {
  const sidekick = yield* Sidekick.get();
  if (sidekick === undefined) {
    throw new Error("This action needs an <XMD.Repl> with a scripted Sidekick.");
  }
  return sidekick;
}

function* action(command: Command) {
  const terminal = yield* TerminalContext.get();
  if (terminal === undefined) {
    throw new Error("Use terminal actions inside <Terminal> or <XMD.Repl>");
  }
  return yield* terminal.execute(command);
}

function registration(
  name: string,
  fn: FunctionComponent,
  properties: NonNullable<PropsSchema["properties"]> = {},
  required: string[] = [],
): ComponentRegistration {
  return {
    name,
    origin: "examples/repl-bench/plugin.ts",
    props: { type: "object", properties, required, additionalProperties: false },
    fn,
  };
}

const integer = { type: "integer" };
const string = { type: "string" };
const boolean = { type: "boolean" };
const strings = { type: "array", items: string };
const cell = {
  type: "object",
  properties: { row: integer, column: integer },
  required: ["row", "column"],
  additionalProperties: false,
};
const dimensions = { columns: integer, rows: integer };
const replLaunch = {
  ...registration("XMD.Repl", XmdRepl, {
    ...dimensions,
    expectExit: boolean,
    waitTimeout: string,
    noColor: boolean,
    scenario: string,
    "sidekick-agent": string,
    "sidekick-loop": string,
    entryPermissionFixture: boolean,
    entryBenchFixture: boolean,
    include: strings,
    mount: strings,
    plugins: strings,
    mounted: boolean,
    todoRefresh: { type: "string", enum: ["startup-only"] },
    draft: {
      type: "object",
      properties: { lines: integer },
      required: ["lines"],
      additionalProperties: false,
    },
    history: {
      type: "object",
      properties: { rounds: integer, linesPerRound: integer },
      required: ["rounds", "linesPerRound"],
      additionalProperties: false,
    },
    allowAbsolute: boolean,
  }),
  captures: ["resume"],
};
const launchActions = [
  registration("XMD.Repl.Revision", function* () {
    (yield* TerminalContext.expect()).requireLaunch();
    return (yield* LaunchRevision.get()) ?? null;
  }),
  registration(
    "XMD.Repl.SidekickPrompt",
    function* (props) {
      return yield* (yield* scriptedSidekick()).prompt(z.string().min(1).parse(props.text));
    },
    { text: string },
    ["text"],
  ),
  registration("XMD.Repl.Sidekick.Messages", function* () {
    const read = yield* LaunchMessages.get();
    if (read === undefined) {
      throw new Error("<XMD.Repl.Sidekick.Messages> needs an active child <XMD.Repl> launch.");
    }
    return yield* read();
  }),
  registration(
    "XMD.Repl.Sidekick.AwaitMessageHandled",
    function* (props) {
      return yield* (yield* scriptedSidekick()).exchange(MessageReference.parse(props.message));
    },
    { message: { type: "object" } },
    ["message"],
  ),
  registration(
    "XMD.Repl.SidekickStatus",
    function* ({ timeout }) {
      const sidekick = yield* scriptedSidekick();
      if (timeout === undefined) {
        return yield* sidekick.status();
      }
      const duration = parseDuration(
        z.string().parse(timeout),
        "<XMD.Repl.SidekickStatus timeout>",
      );
      return yield* race([
        sidekick.status(),
        (function* () {
          yield* sleep(duration);
          throw new Error("Timed out reading live Sidekick status.");
        })(),
      ]);
    },
    { timeout: string },
  ),
  registration(
    "XMD.Repl.Entry",
    function* (props) {
      const { entry, status, timeout, during } = z
        .object({
          entry: z.int().positive().optional(),
          status: z.enum(entryStatuses).optional(),
          during: MessageReference.optional(),
          timeout: z.string().optional(),
        })
        .parse(props);
      const duration =
        timeout === undefined
          ? yield* WaitTimeout.get()
          : parseDuration(timeout, "<XMD.Repl.Entry timeout>");
      const sidekick = yield* scriptedSidekick();
      return yield* observeEntry(
        sidekick.status,
        { entry, status },
        duration,
        during === undefined ? undefined : sidekick.follow(during),
      );
    },
    {
      entry: integer,
      status: { type: "string", enum: [...entryStatuses] },
      timeout: string,
      during: { type: "object" },
    },
  ),
  registration(
    "XMD.Repl.EntryOutput",
    function* (props) {
      return yield* (yield* scriptedSidekick()).output(z.int().positive().parse(props.entry));
    },
    { entry: integer },
    ["entry"],
  ),
];

const focusActions = Object.entries({
  Message: "1",
  Transcript: "4",
  SelectedWork: "5",
  Draft: "2",
  Tabs: "6",
  RightReading: "6",
  Todo: "6",
  History: "3",
  SurfaceBar: "4",
}).map(([area, key]) =>
  registration(`Repl.Focus.${area}`, function* () {
    yield* action({
      action: "focus-shortcut",
      digit: key,
      ...(area === "Draft" ? { draft: true } : {}),
      ...(area === "RightReading" ? { read: true, tab: "Sidekick" } : {}),
      ...(area === "Todo" ? { tab: "Todo" } : {}),
      ...(area === "Tabs" ? { tab: "Bindings" } : {}),
      timeout: yield* WaitTimeout.get(),
    });
  }),
);

const sidekickActions = [
  registration(
    "Repl.Panes.Round",
    function* (props) {
      const text = z.string().parse(props.text);
      return z
        .object({
          heading: z.string(),
          body: z.string(),
          source: z.string().optional(),
          output: z.string().optional(),
          bar: z.string(),
          actions: z.string(),
          right: z.int(),
          barEnd: point.optional(),
          actionsEnd: point.optional(),
          brackets: z.array(z.object({ line: z.string(), foreground: z.int().optional() })),
          focus: point.optional(),
          control: point.optional(),
          controlForeground: z.int().optional(),
        })
        .parse(
          yield* action({
            action: "read-round-pane",
            text,
            brackets: z.int().optional().parse(props.brackets),
            timeout: yield* WaitTimeout.get(),
          }),
        );
    },
    { text: string, brackets: integer },
    ["text"],
  ),
  registration("Repl.Sidekick.ReadComposer", function* () {
    return composerReading.parse(yield* action({ action: "read-composer" }));
  }),
  registration("Repl.Sidekick.Activate", function* () {
    yield* action({ action: "activate-sidekick", timeout: yield* WaitTimeout.get() });
  }),
  registration("Repl.Sidekick.OpenAnswer", function* () {
    yield* action({ action: "open-sidekick-answer", timeout: yield* WaitTimeout.get() });
  }),
];

const terminalActions = [
  registration(
    "Terminal.Screenshot",
    function* (props) {
      const name = screenshotName.parse(props.name);
      const format = z.enum(["png", "svg"]).optional().parse(props.format);
      return z.string().parse(yield* action({ action: "screenshot", name, format }));
    },
    { name: string, format: { type: "string", enum: ["png", "svg"] } },
    ["name"],
  ),
  registration(
    "Terminal.Focus",
    function* (props) {
      z.literal("sidekick-composer").parse(props.target);
      yield* action({ action: "focus" });
    },
    { target: string },
    ["target"],
  ),
  registration(
    "Terminal.Type",
    function* (props) {
      yield* action({ action: "type", text: z.string().parse(props.text) });
    },
    { text: string },
    ["text"],
  ),
  registration(
    "Terminal.Key",
    function* (props) {
      yield* action({ action: "key", key: z.string().min(1).parse(props.key) });
    },
    { key: string },
    ["key"],
  ),
  registration(
    "Terminal.Resize",
    function* (props) {
      yield* action({ action: "resize", ...size.parse(props) });
    },
    dimensions,
    ["columns", "rows"],
  ),
  registration(
    "Terminal.Region",
    function* (props, invocation) {
      if (!invocation.hasContent()) {
        throw new Error("Use a paired <Terminal.Region>");
      }
      (yield* TerminalContext.expect()).requireLaunch();
      const name = region.parse(props.name);
      const focused = z.boolean().optional().parse(props.focused);
      if (focused !== undefined && name !== "sidekick-composer") {
        throw new Error("Only the sidekick-composer region takes focused");
      }
      yield* RegionContext.set(name);
      yield* RegionFocus.set(focused);
      return yield* content();
    },
    { name: string, focused: boolean },
    ["name"],
  ),
  registration(
    "Terminal.Hover",
    function* (props) {
      yield* action({ action: "hover", at: point.parse(props.at) });
    },
    { at: cell },
    ["at"],
  ),
  registration(
    "Terminal.Click",
    function* (props) {
      yield* action({ action: "click", at: point.parse(props.at) });
    },
    { at: cell },
    ["at"],
  ),
  registration(
    "Terminal.Scroll",
    function* (props) {
      const at = point.optional().parse(props.at);
      const region = yield* RegionContext.get();
      if (props.pattern === undefined && props.delta === undefined) {
        throw new Error("Terminal.Scroll requires delta or pattern");
      }
      if (props.pattern === undefined) {
        yield* action({ action: "scroll", at, region, delta: z.int().parse(props.delta) });
        return;
      }
      if (props.delta !== undefined) {
        throw new Error("Terminal.Scroll takes delta or pattern, not both");
      }
      const tick = z.int().positive().default(16).parse(props.tick);
      for (const step of wheelSteps(z.string().parse(props.pattern))) {
        yield* action(
          step.kind === "pause"
            ? { action: "pause", ticks: step.ticks, tick }
            : { action: "scroll", at, region, delta: step.delta },
        );
      }
    },
    { delta: integer, pattern: string, tick: integer, at: cell },
    [],
  ),
  registration(
    "Terminal.WaitForText",
    function* (props) {
      const { timeout, focused: holdsFocus, ...options } = wait.parse(props);
      const unique = yield* hasBinding();
      if (options.count !== undefined && (unique || options.present !== undefined)) {
        throw new Error("WaitForText count cannot be combined with as or present");
      }
      const result = yield* action({
        action: "wait",
        ...options,
        unique,
        holdsFocus,
        region: yield* RegionContext.get(),
        focused: yield* RegionFocus.get(),
        timeout:
          timeout === undefined
            ? yield* WaitTimeout.get()
            : parseDuration(timeout, "<Terminal.WaitForText timeout>"),
      });
      return point.nullable().parse(result);
    },
    {
      text: string,
      timeout: string,
      at: cell,
      row: integer,
      column: integer,
      count: integer,
      present: boolean,
      bold: boolean,
      focused: boolean,
      endOfLine: boolean,
    },
    ["text"],
  ),
];

export default Plugin({
  name: "repl-bench",
  *install({ command }): Operation<undefined> {
    if (command === "repl") {
      yield* EntryBench.set(true);
    }
    if (command === "test" || command === "repl") {
      yield* registerComponents([
        registration("Terminal", Terminal, dimensions, ["columns", "rows"]),
        registration("ReplBench.SidekickProvider.Record", RecordProviderRequests),
        registration("ReplBench.PeerRun", peerRun),
        registration("ReplBench.SourceRun", sourceRun),
        registration("XMD.Build", XmdBuild, { checkout: string, expectedRevision: string }, [
          "checkout",
        ]),
        replLaunch,
        { ...replLaunch, name: "ReplBench" },
        registration(
          "ReplBench.TypingLatency",
          TypingLatency,
          {
            baseline: string,
            candidate: string,
            baselineRevision: string,
            candidateRevision: string,
            report: string,
          },
          ["baseline", "candidate", "baselineRevision", "candidateRevision", "report"],
        ),
        registration(
          "ReplBench.SidekickProvider.Requests",
          function* (props) {
            const requests = yield* ProviderRequests.get();
            if (!requests) {
              throw new Error(
                "Read Sidekick provider requests inside a ReplBench.SidekickProvider.Record launch.",
              );
            }
            return yield* requests(
              props.includeSetup === true,
              z.string().optional().parse(props.method),
            );
          },
          {
            includeSetup: boolean,
            method: { type: "string", enum: ["session/new", "session/load", "session/prompt"] },
          },
        ),
        ...launchActions,
        ...launchActions.map((entry) => ({
          ...entry,
          name: entry.name.replace("XMD.Repl.", "ReplBench."),
        })),
        ...terminalActions,
        ...focusActions,
        ...sidekickActions,
        ...terminalActions.map((entry) => ({
          ...entry,
          name: entry.name.replace("Terminal.", "ReplBench."),
        })),
      ]);
    }
    return undefined;
  },
});
