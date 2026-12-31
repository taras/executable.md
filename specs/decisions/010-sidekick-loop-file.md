# Sidekick's loop is a file the person selects

Date: 2026-12-30

Approved through issue [#2015](https://github.com/taras/executable.md/issues/2015),
the last story of [#1966](https://github.com/taras/executable.md/issues/1966). It
settles the two questions that issue left open: an interrupted exchange whose file
also changed, and how a failed setup is presented.

## Context

[Decision 009](009-sidekick-conversation-loop.md) runs Sidekick's conversation as one
document. Nobody could open that document, and a changed one was only used by a new
process. An earlier draft (#1994) copied the loop into each session and decided
between passes which copy to run.

## Decision

**The loop is one selected file.** A session uses the packaged document, or the file
`--sidekick-loop` names. The first Save of a changed default asks for a path and
selects that file. Later saves write to it. Nothing finds a loop by itself, and the
session keeps no copy, so a later launch names the file again. Reopening a session
accepts the option too.

**The reopen command carries the selection.** As agreed in [#1966](https://github.com/taras/executable.md/issues/1966),
the command includes the full path so it still selects the same program when
run from another directory. A shared location cannot choose a program to run,
so the path stays outside the URL. The button identifies the active text with
one cell for either icon so changing revisions keeps neighboring controls in place.

**Any valid change to that file is used.** The writer does not matter: the editor,
another program and Sidekick's own tools are all trusted, because the person selected
the file. Text the editor has not saved is not used, and the editor never saves
Sidekick's own change to the loop: the person does.

**One revision runs at a time, and it is replaced where it waits for a message.** The
file is watched from outside the running document. When it holds a new program that can
run, the REPL ends the old document, waits for everything that document held to be
released, and only then starts the new one. While Sidekick is idle this happens at
once. During an exchange it happens when the exchange is over, including the Round it
admitted and the turn that Round's result gets. Only the latest program waits.

**A program that cannot run changes nothing.** The running revision continues, and the
reason is shown with its line.

**Recovery never crosses programs.** Decision 009's continuation applies while the
source is the same. When the source changed, the new program starts from its
beginning with new bindings, and the interrupted exchange reaches the agent through
the existing recovery account. Its message is not sent again and the old program is
not started to finish it.

**A loop that stops before it sends its message waits for the person.** This covers a
step that fails before the loop asks for a message, and one that fails after taking a
message but before anything was sent. The message goes back to the front of the queue.
The REPL shows the reason with **Retry** and **Open loop**, saves both facts in the
history, and starts the loop again only on **Retry** or when the file holds a
different program that can run. Either one starts from the beginning with a new
journal, also after reopening. When it starts, the waiting messages go on by
themselves. A loop that stops after the message was sent keeps decision 009's rule:
the next message continues the run.

**Stop keeps a message nobody has.** A person can press **Stop Sidekick** while the loop
sets up or before it prompts. Their message then returns to the front of the queue, and
the queue is held until they resume it. A message that was saved, or that any session
may have been given, does not return. A message from an ACP attachment is cancelled,
because its sender is told and can send it again. A clean Exit saves such a message with
the waiting ones, as if it had not started. Stop is no failure of the loop, so
decision 009's continuation still applies.

**Change** and **Ask** do not need the loop. They pass the messages that wait for it, so
Sidekick can help repair it.

The [REPL specification](../repl-spec.md#sidekicks-loop) owns the rules.

## Alternatives

- **Keep the previous revision running when the new one fails to start.** Its
  resources are already released. Starting it again would repeat its setup and run a
  program the person has replaced.
- **Start the failed setup again with each message.** Every message would repeat the
  steps that had already succeeded.
- **Give a waiting message the finished Round's result while a change is pending.** The
  exchange would then span two programs. The Round's result gets its own turn under the
  program that ran it, and the message starts under the new one.
- **Continue a failed setup from its journal.** The resources its finished steps held
  were released when it stopped, so replaying those steps would skip acquiring them.

## Trade-offs

- **Retry** repeats setup steps that had succeeded. The person asks for it once, and the
  steps start with nothing held.
- A saved change is not used by the exchange it was saved during, even to repair it.
  **Stop Sidekick** ends that exchange, and the next message uses the change.
- A directory notification can be lost ([#1975](https://github.com/taras/executable.md/issues/1975)).
  Some places, such as a sandbox or a network drive, report nothing at all. The file is
  also read before each message is accepted, so a message never runs an older program
  than the file held, and every two seconds, so an idle replacement is at most that late.
- Two sessions can select one file. A save in either is used by both.
- Follow is gone. A loop that does not prompt with the result leaves a finished Round
  with the person.
- Sidekick is asked about every permission request of a Round it submitted, because no
  setting turns that off and the REPL cannot tell what a loop will do. The person can
  answer first.
- What a loop's commands print is not shown, because the REPL draws on that terminal. A
  failed command's error output is its reason.
