/**
 * @module
 * Runtime Context APIs for executable markdown.
 *
 * `API` is available for middleware (`.around()`).
 * For normal calls, import operations directly.
 *
 * The domain APIs:
 * - `API.Process` — subprocess execution (`exec`)
 * - `API.Fs` — the low-level host filesystem (`readTextFile`, `writeTextFile`,
 *   `stat`, `lstat`, `readDirectory`, `glob`, `realpath`, `ensureDir`, `rename`,
 *   `remove`)
 * - `API.Files` — document filesystem access as whole semantic operations,
 *   with no host default. `useHostFiles()` installs the host provider. Its
 *   `readTextFile` accepts an optional transform on the request, which projects
 *   the authorized text before it leaves the provider.
 * - `API.Fetch` — HTTP requests (`fetch`)
 * - `API.Env` — the host: variables, platform info, the command that invokes
 *   this xmd, and eval-block compilation
 *   (`cwd`, `env`, `platform`, `command`, `compile`)
 * - `API.Service` — scoped attached service startup (`startService`)
 * - `NativeLauncher` — handing one native agent UI the foreground terminal
 *   (`reserveTerminal`, `flushOutput`, `notifyTerminal`, `nativeLaunch`)
 * - `Config` — shared execution config (`timeout`, `timeoutExec`, `timeoutFetch`,
 *   `verbose`)
 * - `Permissions` — whether this scope may perform the semantic operation
 *   `API.Files` or `API.Fetch` is about to carry out (`files`, `fetch`)
 *
 * See `apis.ts` for architecture rationale.
 * See `@executablemd/runtime/test` for composable test stubs.
 */

export { API } from "./apis.ts";
export {
  exec,
  readTextFile,
  writeTextFile,
  stat,
  lstat,
  readDirectory,
  glob,
  realpath,
  ensureDir,
  rename,
  remove,
  fetch,
  cwd,
  env,
  platform,
  command,
  compile,
  useQuietProcessOutput,
} from "./apis.ts";
export type {
  DirectoryEntry,
  EvalBlock,
  FetchInit,
  FetchOperation,
  LinkStatResult,
  ResponseHeaders,
  RuntimeFetchResponse,
  StatResult,
} from "./apis.ts";
export {
  Service,
  SERVICE_HOSTNAME,
  SERVICE_READY_PREFIX,
  ServiceProcessExitBeforeReadyError,
  ServiceProtocolDuplicateError,
  ServiceProtocolHostnameMismatchError,
  ServiceProtocolIncompatibleError,
  ServiceProtocolMalformedError,
  ServiceProtocolTokenMismatchError,
  ServiceProviderError,
  ServiceStartupTimeoutError,
  ServiceTeardownError,
  ServiceUnexpectedExitError,
  parseServiceReadyRecord,
  startService,
} from "./service.ts";
export type {
  ServiceEndpoint,
  ServiceHandler,
  ServiceAttachment,
  ServiceStartOptions,
} from "./service.ts";
export { Config, timeout, timeoutExec, timeoutFetch, verbose } from "./config.ts";
export type { ConfigApi } from "./config.ts";
export { asDuration, durationError, parseDuration } from "./duration.ts";
export { FETCH_NOT_PERMITTED_MESSAGE, Permissions } from "./permissions.ts";
export type { PermissionsApi } from "./permissions.ts";
export type { ProcessExecOptions, ProcessOutcome } from "./apis.ts";
export {
  asFilesFatal,
  FILES_ERROR,
  FILES_ERROR_MESSAGE,
  FILES_FATAL,
  FILES_INVARIANT_MESSAGE,
  FILES_OPERATION_DENIED_MESSAGE,
  FILES_PROVIDER_UNAVAILABLE_MESSAGE,
  FILES_WRITE_SUCCESS,
  Files,
  FilesError,
  FilesInvariantError,
  FilesOperationDeniedError,
  FilesProviderUnavailableError,
  fileWriteFailure,
  fileWriteSuccess,
  filesFailure,
  isFilesFatal,
  parseFilesPhase,
  parseFilesReason,
  parseFileWriteFailure,
  parseFileWritePhase,
  parseFileWriteSuccess,
  parseFilesFailure,
  parseFilesFatal,
} from "./files.ts";
export type {
  FileCopyInput,
  FilePathInput,
  FileReadInput,
  FilesDeniableOperation,
  FilesErrorData,
  FilesFailureData,
  FilesFatalData,
  FilesFatalFailure,
  FilesHandler,
  FilesInvariantCategory,
  FilesOperation,
  FilesPhase,
  FilesReason,
  FileWriteFailureData,
  FileWriteInput,
  FileWritePhase,
  FileWriteSuccess,
  FileWriteTarget,
  GlobInput,
} from "./files.ts";
export {
  flushOutput,
  installControlledLauncher,
  installForegroundLauncher,
  NATIVE_LAUNCHER_UNAVAILABLE,
  NativeLauncher,
  NativeLauncherUnavailableError,
  nativeLaunch,
  NO_TERMINAL,
  notifyTerminal,
  reserveTerminal,
} from "./launcher.ts";
export type {
  ControlledLauncherOptions,
  NativeLauncherHandler,
  NativeLaunchOutcome,
  NativeLaunchRequest,
} from "./launcher.ts";
export {
  hostFilesHandler,
  useHostFiles,
  captureHostFilesAccess,
  hostFileAccessReason,
} from "./host-files.ts";
export type {
  HostFilesEvent,
  HostFilesObserver,
  HostFilesOptions,
  HostFilesAccess,
} from "./host-files.ts";
export {
  AgentSessionBusy,
  agentSessionKeyDigest,
  AgentSessionOwnershipError,
  AgentSessionRecoveryRequired,
  parseAgentSessionOwnership,
  serializeAgentSessionOwnership,
} from "./agent-session-coordinator.ts";
export type {
  AgentSessionCoordinator,
  AgentSessionForcedRecovery,
  AgentSessionForceRecoveryReceipt,
  AgentSessionHost,
  AgentSessionKey,
  AgentSessionOwner,
  AgentSessionOwnerKind,
  AgentSessionOwnership,
  AgentSessionOwnershipAdministration,
  AgentSessionOwnershipFailureCode,
  AgentSessionOwnershipInspection,
  AgentSessionOwnershipRecord,
} from "./agent-session-coordinator.ts";
export {
  createAgentSessionHostFromIO,
  createDenoAgentSessionCoordinator,
  createDenoAgentSessionHost,
  hasDenoAgentSessionCoordinator,
} from "./deno-agent-session-coordinator.ts";
export type { AgentSessionHostFile, AgentSessionHostIO } from "./deno-agent-session-coordinator.ts";
export { createBunAgentSessionHostIO } from "./bun-agent-session-io.ts";
export { ExecutableObservationError } from "./executable-observer.ts";
export type {
  ExecutableObserver,
  ExecutableRefusal,
  ObservedExecutable,
} from "./executable-observer.ts";
export {
  createDenoExecutableObserver,
  hasDenoExecutableObserver,
} from "./deno-executable-observer.ts";

export { hostClaudeExecutable, hostCodexExecutable } from "./node-host-agent-executable.ts";
