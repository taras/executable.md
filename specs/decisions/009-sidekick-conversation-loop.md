# Sidekick's conversation is one running document

Date: 2026-12-30

Approved through issue [#2014](https://github.com/taras/executable.md/issues/2014),
the second story of [#1966](https://github.com/taras/executable.md/issues/1966).

## Context

The REPL decided when Sidekick took a message, when its response ran and when it
got another turn. Nobody could read or change that order. An earlier draft
(#1994) moved one pass into a document and kept both repetitions in the REPL, so
the document still did not show the conversation.

## Decision

The packaged document `sidekick/loop.md` runs the whole conversation. Its outer
`<Loop>` takes one message at a time and its inner `<Loop>` prompts, evaluates
and decides whether to prompt again. One execution of it serves every message.

- `<Sidekick.NextMessage>` returns the next message of the existing queue.
- `<Prompt>` is the ordinary component. In this document, a Prompt that names no
  session and resolves to the conversation's own agent is a turn of the active
  Sidekick conversation. Every other Prompt resolves as it does anywhere else.
- `<Sidekick.Evaluate>` runs one complete response under Sidekick's restricted
  evaluator and returns a `Result`: the text to send next, or `null` when nothing
  is owed. The public `<Evaluate>` is unchanged.

A failed Prompt throws in this document, whether or not it sets `throwOnError`.
The partial text of a failed turn therefore never reaches `<Sidekick.Evaluate>`.

The execution is journaled in Sidekick's history with its exact source. When an
exchange is stopped or fails, or the process is lost, the next message continues
the same run from the point where it last waited for a message. Completed effects
before that point replay. The unfinished exchange is not resumed: its saved
records and the existing recovery account tell the agent what it did.

**Change** and **Ask** in the editor go to Sidekick directly and run none of the
document's steps, as #1966 requires.

The [REPL specification](../repl-spec.md#the-conversation-loop) owns the rules.

## Alternatives

- **Resume inside the unfinished exchange.** Replay would offer the interrupted
  Prompt or evaluation again. The provider may already have taken that turn, so
  this could deliver it twice.
- **Start the document again after every Stop, failure and reopen.** This needs no
  journal, but it repeats the steps written before the outer loop.
- **Return the partial text and let `<Sidekick.Evaluate>` ignore it.** The
  document would survive a provider failure without restarting, but any other
  step could still use text the agent did not finish.

## Trade-offs

- Stop and an uncaught failure end the running document. Resources it held before
  the outer loop are released and acquired again with the next message.
- Continuing a run replays every earlier exchange, so it takes longer as the
  conversation grows. The history grows faster too. Beside what the conversation
  saves, the packaged document's journal holds each message twice, as what
  `<Sidekick.NextMessage>` returned and as what `<Prompt>` sent. It holds each
  result `<Sidekick.Evaluate>` returned twice in the same way, and each response
  once.
- A document can stop using a result, prompt again after `null` or never ask for
  another message. The REPL still limits refused programs, records deliveries and
  holds uncertain ones, whatever the document does.
- When a message is waiting as a Round finishes, the Round's result travels with
  that message instead of getting a turn of its own, as before. The document sees
  `null` and takes the message.
