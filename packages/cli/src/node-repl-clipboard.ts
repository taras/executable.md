/**
 * Platform clipboard helper for Node, Deno, Bun and compiled REPL hosts.
 *
 * Uses the host clipboard command (`pbcopy`, `clip`, `wl-copy`, `xclip`, or
 * `xsel`) so a zero exit status confirms that the host accepted the payload.
 * When no host clipboard command is available, delegates to the default
 * request-only terminal transport.
 */

import { spawn } from "node:child_process";
import process from "node:process";
import { action, Err, Ok, type Operation, type Result } from "effection";

import { ReplClipboard, type ReplClipboardWrite } from "./repl/clipboard.ts";

interface ClipboardCommand {
  readonly command: string;
  readonly args: readonly string[];
}

function clipboardCommands(
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
): readonly ClipboardCommand[] {
  if (platform === "darwin") {
    return [{ command: "pbcopy", args: [] }];
  }
  if (platform === "win32") {
    return [{ command: "clip", args: [] }];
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
  spec: ClipboardCommand,
  text: string,
): Operation<CommandOutcome> {
  return action<CommandOutcome>((resolve) => {
    const child = spawn(spec.command, [...spec.args], {
      stdio: ["pipe", "ignore", "ignore"],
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
export function useNodeReplClipboard(): Operation<void> {
  return ReplClipboard.around(
    {
      *write([text], next): Operation<Result<ReplClipboardWrite>> {
        const candidates = clipboardCommands(process.platform, process.env);
        for (const spec of candidates) {
          const outcome = yield* runClipboardCommand(spec, text);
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
