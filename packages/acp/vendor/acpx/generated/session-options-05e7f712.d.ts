import { ChildProcess, SpawnOptions } from "node:child_process";
import { AgentCapabilities, AnyMessage, ContentBlock, CreateElicitationRequest, ElicitationContentValue, JsonRpcId, McpServer, McpServer as McpServer$1, RequestPermissionRequest, SessionConfigOption, SessionNotification as SessionNotification$1, ToolKind } from "@agentclientprotocol/sdk/unstable";
type PromptInput = ContentBlock[];
type AcpPermissionRequest = {
  sessionId: string;
  raw: RequestPermissionRequest;
  inferredKind: ToolKind | undefined;
};
type AcpPermissionDecision = {
  outcome: "selected";
  optionId: string;
} | {
  outcome: "allow_once";
} | {
  outcome: "allow_always";
} | {
  outcome: "reject_once";
} | {
  outcome: "reject_always";
} | {
  outcome: "cancel";
};
type AcpPermissionHandler = (request: AcpPermissionRequest, context: {
  signal: AbortSignal;
}) => Promise<AcpPermissionDecision | undefined>;
declare const ACP_ELICITATION_MODES: readonly ["form", "url"];
type AcpElicitationMode = (typeof ACP_ELICITATION_MODES)[number];
type AcpElicitationRequest = CreateElicitationRequest;
type AcpElicitationContext = {
  /** Exact JSON-RPC id of the outer `elicitation/create` request. */
  requestId: JsonRpcId;
  /** Aborts with the request itself or its owning prompt turn/session. */
  signal: AbortSignal;
};
type AcpElicitationResponseMeta = {
  _meta?: Record<string, unknown> | null;
};
type AcpElicitationResponse = ({
  action: "accept";
  content?: Record<string, ElicitationContentValue> | null;
} & AcpElicitationResponseMeta) | ({
  action: "decline";
} & AcpElicitationResponseMeta) | ({
  action: "cancel";
} & AcpElicitationResponseMeta);
type AcpElicitationHandler = (request: AcpElicitationRequest, context: AcpElicitationContext) => Promise<AcpElicitationResponse>;
declare const PERMISSION_MODES: readonly ["approve-all", "approve-reads", "deny-all"];
type PermissionMode = (typeof PERMISSION_MODES)[number];
declare const AUTH_POLICIES: readonly ["skip", "fail"];
type AuthPolicy = (typeof AUTH_POLICIES)[number];
declare const NON_INTERACTIVE_PERMISSION_POLICIES: readonly ["deny", "fail"];
type NonInteractivePermissionPolicy = (typeof NON_INTERACTIVE_PERMISSION_POLICIES)[number];
declare const PERMISSION_POLICY_ACTIONS: readonly ["approve", "deny", "escalate"];
type PermissionPolicyAction = (typeof PERMISSION_POLICY_ACTIONS)[number];
type PermissionPolicy = {
  autoApprove?: string[];
  autoDeny?: string[];
  escalate?: string[];
  defaultAction?: PermissionPolicyAction;
};
type PermissionEscalationEvent = {
  type: "permission_escalation";
  sessionId: string;
  toolCallId: string;
  toolName?: string;
  toolTitle: string;
  toolInput?: unknown;
  toolKind?: ToolKind;
  action: "escalate";
  matchedRule?: string;
  message: string;
  timestamp: string;
};
type AcpJsonRpcMessage = AnyMessage;
type AcpMessageDirection = "outbound" | "inbound";
type PermissionStats = {
  requested: number;
  approved: number;
  denied: number;
  cancelled: number;
};
type ClientOperationMethod = "session/request_permission" | "fs/read_text_file" | "fs/write_text_file" | "terminal/create" | "terminal/output" | "terminal/wait_for_exit" | "terminal/kill" | "terminal/release";
type ClientOperationStatus = "running" | "completed" | "failed";
type ClientOperation = {
  method: ClientOperationMethod;
  status: ClientOperationStatus;
  summary: string;
  details?: string;
  timestamp: string;
};
type SessionEventLog = {
  active_path: string;
  segment_count: number;
  max_segment_bytes: number;
  max_segments: number;
  last_write_at?: string;
  last_write_error?: string | null;
};
type AcpProcessLaunchScope = Readonly<{
  kind: "client";
}> | Readonly<{
  kind: "runtime-session";
  sessionKey: string;
}> | Readonly<{
  kind: "runtime-probe";
  agent: string;
}>;
type AcpProcessLaunch = Readonly<{
  launchId: string;
  scope: AcpProcessLaunchScope;
  command: string;
  args: readonly string[];
  cwd: string;
}>;
type AcpProcessStarted = AcpProcessLaunch & Readonly<{
  pid: number;
  startedAt: string;
}>;
type AcpProcessSpawnFailure = AcpProcessLaunch & Readonly<{
  error: unknown;
  failedAt: string;
}>;
type AcpProcessExit = AcpProcessStarted & Readonly<{
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  exitedAt: string;
}>;
/**
 * Optional process lifecycle seam for embedding hosts that persist their own
 * launch ownership. Pre-spawn and spawned hooks are admission boundaries:
 * rejecting either aborts startup, and a process rejected after spawn is
 * terminated before the error is returned. Failure and exit hooks are
 * best-effort observations and cannot replace the launch or exit outcome.
 */
type AcpProcessLifecycle = {
  onBeforeSpawn?: (launch: AcpProcessLaunch) => Promise<void> | void;
  onSpawned?: (process: AcpProcessStarted) => Promise<void> | void;
  onSpawnFailed?: (failure: AcpProcessSpawnFailure) => Promise<void> | void;
  onExit?: (exit: AcpProcessExit) => Promise<void> | void;
};
/** Agent child-environment controls forwarded unchanged to `AcpClient`. */
type AgentProcessEnvironment = Pick<AcpClientOptions, "agentProcessEnv" | "agentProcessEnvAllow" | "agentProcessEnvBlock">;
type AcpClientOptions = {
  agentCommand: string;
  agentArgv?: string[];
  /** Trusted child-only environment overlay; never persisted as session options. */
  agentProcessEnv?: Record<string, string>;
  /**
   * Opt-in allowlist: agent children, probes and terminals inherit only process essentials,
   * these parent names and `ACPX_AUTH_*` grants.
   */
  agentProcessEnvAllow?: readonly string[];
  /** Parent environment names that agent children, probes and terminals do not inherit. */
  agentProcessEnvBlock?: readonly string[];
  cwd: string;
  mcpServers?: McpServer$1[];
  permissionMode: PermissionMode;
  nonInteractivePermissions?: NonInteractivePermissionPolicy;
  permissionPolicy?: PermissionPolicy;
  authCredentials?: Record<string, string>;
  authPolicy?: AuthPolicy;
  fs?: boolean;
  terminal?: boolean;
  elicitationModes?: readonly AcpElicitationMode[];
  launchProcess?: (command: string, args: string[], options: SpawnOptions) => ChildProcess;
  processLifecycle?: AcpProcessLifecycle;
  processLaunchScope?: AcpProcessLaunchScope;
  suppressSdkConsoleErrors?: boolean;
  verbose?: boolean;
  sessionOptions?: {
    model?: string;
    allowedTools?: string[];
    disallowedTools?: string[];
    maxTurns?: number;
    systemPrompt?: string | {
      append: string;
    };
    env?: Record<string, string>;
  };
  onAcpMessage?: (direction: AcpMessageDirection, message: AcpJsonRpcMessage) => void;
  onAcpOutputMessage?: (direction: AcpMessageDirection, message: AcpJsonRpcMessage) => void;
  onSessionUpdate?: (notification: SessionNotification$1) => void;
  onClientOperation?: (operation: ClientOperation) => void;
  onPermissionEscalation?: (event: PermissionEscalationEvent) => void;
  onPermissionRequest?: AcpPermissionHandler;
};
declare const SESSION_RECORD_SCHEMA: "acpx.session.v1";
type SessionMessageImage = {
  source: string;
  mime_type?: string;
  size?: {
    width: number;
    height: number;
  } | null;
};
type SessionMessageAudio = {
  source: string;
  mime_type: string;
};
type SessionUserContent = {
  Text: string;
} | {
  Mention: {
    uri: string;
    content: string;
  };
} | {
  Image: SessionMessageImage;
} | {
  Audio: SessionMessageAudio;
};
type SessionToolUse = {
  id: string;
  name: string;
  raw_input: string;
  input: unknown;
  is_input_complete: boolean;
  thought_signature?: string | null;
};
type SessionToolResultContent = {
  Text: string;
} | {
  Image: SessionMessageImage;
};
type SessionToolResult = {
  tool_use_id: string;
  tool_name: string;
  is_error: boolean;
  content: SessionToolResultContent;
  output?: unknown;
};
type SessionAgentContent = {
  Text: string;
} | {
  Thinking: {
    text: string;
    signature?: string | null;
  };
} | {
  RedactedThinking: string;
} | {
  ToolUse: SessionToolUse;
};
type SessionUserMessage = {
  id: string;
  content: SessionUserContent[];
};
type SessionAgentMessage = {
  content: SessionAgentContent[];
  tool_results: Record<string, SessionToolResult>;
  reasoning_details?: unknown;
};
type SessionMessage = {
  User: SessionUserMessage;
} | {
  Agent: SessionAgentMessage;
} | "Resume";
type SessionTokenUsage = {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
  thought_tokens?: number;
  total_tokens?: number;
};
type SessionUsageCost = {
  amount?: number;
  currency?: string;
};
type SessionAvailableCommand = {
  name: string;
  description?: string;
  has_input?: boolean;
};
type SessionAcpxState = {
  session_origin?: "new" | "resume";
  reset_on_next_ensure?: boolean;
  current_mode_id?: string;
  desired_mode_id?: string;
  desired_config_options?: Record<string, string>;
  current_model_id?: string;
  available_models?: string[];
  available_model_names?: Record<string, string>;
  model_control?: "config_option" | "legacy_set_model";
  available_commands?: SessionAvailableCommand[];
  config_options?: SessionConfigOption[];
  session_options?: {
    model?: string;
    allowed_tools?: string[];
    disallowed_tools?: string[];
    max_turns?: number;
    system_prompt?: string | {
      append: string;
    };
    env?: Record<string, string>;
  };
};
type SessionImportedFrom = {
  recordId: string;
  cwdOriginal: string;
  exportedBy: string;
  exportedAt: string;
};
type SessionAgentInfo = {
  name: string;
  version: string;
  title?: string;
};
type SessionRecord = {
  sessionMaterialization?: { state: "pending"; contract: "executablemd.session-materialization/v1" };
  schema: typeof SESSION_RECORD_SCHEMA;
  acpxRecordId: string;
  acpSessionId: string;
  agentSessionId?: string;
  agentCommand: string;
  agentArgv?: string[];
  cwd: string;
  name?: string;
  createdAt: string;
  lastUsedAt: string;
  lastSeq: number;
  lastRequestId?: string;
  eventLog: SessionEventLog;
  closed?: boolean;
  closedAt?: string;
  pid?: number;
  agentStartedAt?: string;
  lastPromptAt?: string;
  lastAgentExitCode?: number | null;
  lastAgentExitSignal?: NodeJS.Signals | null;
  lastAgentExitAt?: string;
  lastAgentDisconnectReason?: string;
  protocolVersion?: number;
  agentCapabilities?: AgentCapabilities;
  /** Agent identity reported by `initialize`; informational, not a capability. */
  agentInfo?: SessionAgentInfo;
  /** `InitializeResponse._meta`, where agents advertise extensions such as steering. */
  initializeMeta?: Record<string, unknown>;
  title?: string | null;
  messages: SessionMessage[];
  updated_at: string;
  cumulative_token_usage: SessionTokenUsage;
  cumulative_cost?: SessionUsageCost;
  request_token_usage: Record<string, SessionTokenUsage>;
  acpx?: SessionAcpxState;
  importedFrom?: SessionImportedFrom;
};
type SystemPromptOption = string | {
  append: string;
};
type SessionAgentOptions = {
  model?: string;
  allowedTools?: string[];
  /**
   * Claude Agent SDK tool deny list, forwarded as
   * `_meta.claudeCode.options.disallowedTools` on session creation, load, and
   * resume, and saved with the session record for reconnects. An explicit
   * empty array is distinct from omission.
   */
  disallowedTools?: string[];
  maxTurns?: number;
  systemPrompt?: SystemPromptOption;
  /**
   * Per-agent environment variables injected into the spawned agent child
   * process and persisted with the session record for reconnects. Keys here
   * override the parent process environment for the spawned child, except
   * acpx-managed auth credential keys. Do not put secrets here; use
   * authCredentials for credentials. Callers are responsible for sanitizing
   * dangerous keys such as `PATH`, `LD_PRELOAD`, and `NODE_OPTIONS` before
   * passing them to acpx.
   */
  env?: Record<string, string>;
};
export { NonInteractivePermissionPolicy as C, SessionRecord as D, PermissionStats as E, PromptInput as O, McpServer as S, PermissionPolicy as T, AcpProcessLifecycle as _, AcpElicitationHandler as a, AgentProcessEnvironment as b, AcpElicitationResponse as c, AcpPermissionDecision as d, AcpPermissionHandler as f, AcpProcessLaunchScope as g, AcpProcessLaunch as h, AcpElicitationContext as i, AcpJsonRpcMessage as l, AcpProcessExit as m, SystemPromptOption as n, AcpElicitationMode as o, AcpPermissionRequest as p, AcpClientOptions as r, AcpElicitationRequest as s, SessionAgentOptions as t, AcpMessageDirection as u, AcpProcessSpawnFailure as v, PermissionMode as w, AuthPolicy as x, AcpProcessStarted as y };
