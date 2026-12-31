# Accept a message for the live Sidekick

Read this when integrating explicit UI or delivered ACP messages with the running
REPL. This CLI-private service belongs to the command that acquired it.

Purpose: accept bounded waiting work and produce one complete, joined Sidekick
exchange at a time, through the existing `owner.message` engine.

Optimized for: sending another instruction while the current exchange still owns
provider generation, response controls, feedback or cleanup.

Friction removed:

- Callers do not implement FIFO, active reservations or saved-at-start timing.
- Attachment cancellation and UI Stop share an exact exchange handle without
  sharing a human queue hold.
- The root reads detached pending facts and projects text/origin/key to the view.
  Presentation receives no exchange handle.

Friction retained:

- The root applies accepted Message revisions and saved Draft acknowledgements on
  its own input loop. Two acknowledgements protect two independent editors.
- UI Stop captures the current exchange and calls `stop` before spawning cancel.
  Messages admitted during that exchange's cleanup join the held queue. `stop`
  also covers a message still being prepared, which stays at the head unsent.
  Attachment cancel calls only its captured exchange's cancel operation.
- Consumers still own their observation scopes and explicit external gates.
  Pending acceptance establishes no saved reference or provider acceptance.
- Ordinary failures hold waiting work until guarded Start or final withdrawal.
  Fatal owner failures end the command. The feedback guard remains independent
  of the queue hold.

## Actual consumers

`program.ts` accepts the captured UI instruction, reports acceptance to its one UI
writer and observes completion independently:

```ts
const admitted = yield* chat.dispatch.send(intent.text, intent.held);
if (!admitted.ok) {
  return { refusal: admitted.error.message };
}
chat.accepted(intent.held);
yield* spawn(function* (): Operation<void> {
  const sent = yield* admitted.value.completion;
  if (!sent.ok) {
    chat.refuse(sent.error.message);
  }
  wakes.send({ kind: "session" });
});
```

The mounted scenario in `repl-sidekick-dispatch.test.ts`, “accepts busy UI Send”,
uses terminal input to send twice while a deterministic provider turn is held.
It observes the queue row, exact composer clearing, one saved message while
waiting, and the successor's saved result with newer composer text intact.

`sidekick-acp/server.ts` retains an attachment's returned handle. Cancel and close
capture it before suspension:

```ts
const exact = held.exchange;
if (exact !== undefined && exact.snapshot.terminal === undefined) {
  cancelled.add(exact);
  yield* exact.cancel();
}
```

The socket scenario in `repl-sidekick-acp.test.ts`, “A5: cancellation joins control
cleanup”, places a UI successor behind the attachment exchange before cancelling.
It proves joined cleanup, automatic successor start without a hold, and inert
stale attachment/handle cancellation. The transport's one-outstanding-exchange
restriction remains independent of shared queue capacity.

## Maintenance

Keep `send`, `current`, `queue`, `hold`, `stop`, `start`, `follow` and exact exchange
observation private to this live command. `send` executes lazily, captures text,
origin and Instruction once, and accepts at most sixteen waiting messages plus
active work, each at most 65536 UTF-8 bytes. Limits refuse before acceptance.

The active reservation carries only its own Instruction. Waiting work takes no
history writer and has no MessageRecord until it starts. Queue rows and keys are
live-only; teardown settles pending cancellation and cold inspection starts none.
A first setup establishes this owner's association; pending messages never move
to a replacement. Admission excludes replacement while messages wait.

A UI Stop passes `cancel("human")`, and the owner retains its `human-stop` record
before releasing the exchange. `stop` holds until `start`, even with an empty
queue. A dispatch also begins stopped when its owner still has an applicable
`human-stop`, and a restored queue starts held. `hold` serves a chat transition:
it holds waiting messages and leaves an existing hold as it is.

`start` waits for the stopped exchange or preparation to join, then releases the
hold and starts the head. The latest `stop` or `start` wins. When feedback
receipt is unknown, the head keeps its place while the root-supplied `reconcile`
and `owner.prepareContinuation` bind it. It then starts through `owner.message`
with that decision and its admitted origin. A dispatch with no `reconcile`
leaves the head waiting. With nothing waiting, the next local message uses that
Start. `queue.working` tells the view which of Stop and Start to offer.

A local message that was neither saved nor given to an agent returns to the head
with its exchange still open, so `start` joins the exchange's task rather than its
completion. A stopped loop holds what needs it: `start` releases the queue, and the
owner's change advances it when the loop starts. A message that returns with a saved
recovery decision keeps the consent of the Start that chose it, and **Change** and
**Ask** pass it only while no receipt is unknown.

While feedback receipt is unknown, the root sends Message through its recovery
route. The dispatch, not the root, decides whether that instruction starts now
or takes its place behind a hold or an earlier message.

Ordinary product edits to labels, fitted rows and navigation belong in the root
and presentation consumers. Execution policy, guard checks, cancellation and
queue settlement belong in `dispatch.ts`. Editor revision policy belongs in
`gate.ts`. The root takes the saved queue before input and hands the remaining
local items back to the repository after a clean Exit joins its work.
