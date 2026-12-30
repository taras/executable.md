# Stop Sidekick ends an exchange; Start Sidekick takes the next message

Date: 2026-12-30

Approved by the maintainer as “start next message”.

## Context

A Round completed, its feedback turn failed, and the chat showed “Feedback
receipt unknown.” A message the person had queued, “supervise the stack and get
it merged”, stayed held. **Resume queue** refused it with “This conversation
holds feedback whose acceptance cannot be established.”, because only a message
written after a retained human Stop could pass the unknown-feedback guard. The
person had no single action that continued the chat, and an empty queue after
Stop left Sidekick ready to start the next admission at once.

The proposed explicit Sidekick loop (#2014) keeps the host responsible for queue
order, recovery and recording exactly which inputs were delivered, and keeps
existing recovery when delivery is uncertain.

## Decision

**Stop Sidekick** ends and joins the Sidekick's execution. Admitted Rounds keep
running. Sidekick stays stopped, with or without waiting messages, and queue
admission starts nothing until **Start Sidekick**.

**Start Sidekick** replaces **Resume queue**, including after a clean reopen
with saved waiting messages. It starts fresh execution in the same chat, takes
the next waiting message once in FIFO order, or waits when nothing waits. The
interrupted exchange stays in the chat; its message, feedback and effects are
not replayed, and a late Round outcome neither resumes it nor becomes feedback
for the new exchange.

Unknown feedback receipt no longer blocks the message Start takes. That message
ends the interrupted exchange through the existing `continue-original` recovery
decision, which binds the message and retires the unresolved requests. The
decision belongs to the person who chose Start; a waiting attachment message it
binds keeps its attachment origin. The
[REPL specification](../repl-spec.md#stop-and-start-sidekick) owns the rule.

## Reconciliation with #2014

- Proof of uncertain delivery stays: the unresolved feedback record, the
  `human-stop` record and “Feedback receipt unknown.” remain in history, and the
  prompt says acceptance remains unknown rather than missing.
- Replay prevention stays: the recovery decision retires the uncertain requests
  and controls, and nothing of the interrupted exchange is sent again.
- Intentional Stop and Start end the exchange. Involuntary recovery keeps its
  conditions: a decision needs the joined exchange of this process or verified
  retained clean ownership, and **Start new chat** and saved recovery decisions
  are unchanged.

## Trade-offs

- A message queued before the Stop is now delivered by Start. Start is the
  consent that **Resume queue** lacked for older work.
- Start takes a waiting attachment message in its FIFO turn rather than asking
  the person to remove it. A saved history can therefore hold an attachment
  message bound to a `continue-original` decision, which earlier builds refuse
  to read.
- New attachment, automatic and Retry messages are still refused while a receipt
  is unknown. Otherwise, attachment prompts wait for Start while stopped.
