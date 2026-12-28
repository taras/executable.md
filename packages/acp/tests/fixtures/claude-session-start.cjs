/**
 * What the scripted Claude CLIs report about the SessionStart hooks they are given.
 *
 * By default they only say that a hook succeeded, so they accept an adapter whose hook
 * cannot start. With FAKE_CLAUDE_HOOK_LOG set they run each hook as the real CLI does: the
 * command and arguments of its settings, in the CLI's own environment, with the event on
 * standard input. The report is then the hook's own result, and the log keeps it.
 */
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");

function ranHooks(session, source) {
  const log = process.env.FAKE_CLAUDE_HOOK_LOG;
  if (!log) {
    return [{ stdout: "", stderr: "", output: "", exit_code: 0, outcome: "success" }];
  }
  const settings = JSON.parse(process.argv[process.argv.indexOf("--settings") + 1]);
  return (settings.hooks?.SessionStart ?? [])
    .filter(({ matcher }) => matcher === undefined || matcher === source)
    .flatMap(({ hooks }) => hooks)
    .map(({ command, args }) => {
      const { status, stdout, stderr } = spawnSync(command, args ?? [], {
        input: JSON.stringify({ hook_event_name: "SessionStart", session_id: session, source }),
        encoding: "utf8",
        timeout: 20_000,
      });
      const { BUN_BE_BUN } = process.env;
      fs.appendFileSync(
        log,
        JSON.stringify({ command, args, source, status, stdout, stderr, BUN_BE_BUN }) + "\n",
      );
      return {
        stdout: stdout ?? "",
        stderr: stderr ?? "",
        output: stdout ?? "",
        exit_code: status ?? 1,
        outcome: status === 0 ? "success" : "error",
      };
    });
}

module.exports = { ranHooks };
