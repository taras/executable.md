/**
 * Platform clipboard helper for Node, Deno, Bun and compiled REPL hosts.
 *
 * Uses a UTF-8-safe host clipboard command (`pbcopy` on macOS with UTF-8
 * locale, `wl-copy` on Wayland, `xclip` or `xsel` on X11) so a zero exit status
 * confirms that the host accepted the payload intact. On platforms without a
 * proven UTF-8-safe helper (including `win32`) or when no helper is installed,
 * delegates to the default request-only terminal transport (OSC 52).
 */

import { spawn as nodeSpawn } from "node:child_process";
import process from "node:process";
import { action, Err, Ok, type Operation, type Result } from "effection";

import { ReplClipboard, type ReplClipboardWrite } from "./repl/clipboard.ts";

interface ClipboardCommand {
  readonly command: string;
  readonly args: readonly string[];
  readonly env?: Readonly<Record<string, string | undefined>>;
}

/** Minimal child-process surface used by {@link useNodeReplClipboard}. */
export interface ClipboardChild {
  readonly stdin: {
    on(event: "error", listener: (error: NodeJS.ErrnoException) => void): unknown;
    off(event: "error", listener: (error: NodeJS.ErrnoException) => void): unknown;
    end(data: string): unknown;
  };
  on(event: "error", listener: (error: NodeJS.ErrnoException) => void): unknown;
  on(event: "close", listener: (code: number | null) => void): unknown;
  off(event: "error", listener: (error: NodeJS.ErrnoException) => void): unknown;
  off(event: "close", listener: (code: number | null) => void): unknown;
  kill(): unknown;
}

/** Host dependencies for {@link useNodeReplClipboard}, injectable in tests. */
export interface ClipboardHost {
  readonly platform?: NodeJS.Platform;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly spawn?: (
    command: string,
    args: readonly string[],
    options: {
      readonly stdio: ["pipe", "ignore", "ignore"];
      readonly env?: Readonly<Record<string, string | undefined>>;
    },
  ) => ClipboardChild;
}

function clipboardCommands(
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
): readonly ClipboardCommand[] {
  if (platform === "darwin") {
    return [{ command: "pbcopy", args: [], env: { ...env, LC_CTYPE: "UTF-8" } }];
  }
  if (platform === "win32") {
    // `clip.exe` decodes stdin in the console code page rather than UTF-8, so
    // `win32` delegates to request-only OSC 52 instead of falsely confirming.
    return [];
  }
  const commands: ClipboardCommand[] = [];
  if (env["WAYLAND_DISPLAY"]) {
    commands.push({ command: "wl-copy", args: [] });
  }
  if (env["DISPLAY"]) {
    commands.push(
      { command: "xclip", args: ["-selection", "clipboard"] },
      { command: "xsel", args: ["--clipboard", "--input"] },
    );
  }
  return commands;
}

type CommandOutcome =
  | { readonly kind: "confirmed" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "refused"; readonly error: Error };

function runClipboardCommand(
  spawner: NonNullable<ClipboardHost["spawn"]>,
  spec: ClipboardCommand,
  text: string,
): Operation<CommandOutcome> {
  return action<CommandOutcome>((resolve) => {
    const child = spawner(spec.command, [...spec.args], {
      stdio: ["pipe", "ignore", "ignore"],
      ...(spec.env === undefined ? {} : { env: spec.env }),
    });
    let settled = false;
    const finish = (outcome: CommandOutcome): void => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(outcome);
    };
    const onError = (error: NodeJS.ErrnoException): void => {
      if (error.code === "ENOENT") {
        finish({ kind: "unavailable" });
      } else {
        finish({ kind: "refused", error });
      }
    };
    const onClose = (code: number | null): void => {
      if (code === 0) {
        finish({ kind: "confirmed" });
      } else {
        finish({
          kind: "refused",
          error: new Error(`${spec.command} exited with status ${code ?? "unknown"}`),
        });
      }
    };
    const onStdinError = (error: NodeJS.ErrnoException): void => {
      if (error.code !== "EPIPE") {
        finish({ kind: "refused", error });
      }
    };
    child.on("error", onError);
    child.on("close", onClose);
    child.stdin.on("error", onStdinError);
    child.stdin.end(text);
    return () => {
      child.off("error", onError);
      child.off("close", onClose);
      child.stdin.off("error", onStdinError);
      if (!settled) {
        child.kill();
      }
    };
  });
}

/** Install the platform clipboard adapter for the calling scope. */
export function useNodeReplClipboard(host: ClipboardHost = {}): Operation<void> {
  const spawner: NonNullable<ClipboardHost["spawn"]> =
    host.spawn ?? ((command, args, options) => nodeSpawn(command, [...args], options));
  return ReplClipboard.around(
    {
      *write([text], next): Operation<Result<ReplClipboardWrite>> {
        const platform = host.platform ?? process.platform;
        const env = host.env ?? process.env;
        const candidates = clipboardCommands(platform, env);
        for (const spec of candidates) {
          const outcome = yield* runClipboardCommand(spawner, spec, text);
          if (outcome.kind === "confirmed") {
            return Ok({ kind: "confirmed" });
          }
          if (outcome.kind === "refused") {
            return Err(outcome.error);
          }
        }
        return yield* next(text);
      },
    },
    { at: "min" },
  );
}
