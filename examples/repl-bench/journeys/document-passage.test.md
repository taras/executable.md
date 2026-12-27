<Cwd as="checkout" />
<Let as="fixtures" value={checkout + "/examples/repl-bench/fixtures"} />

<Let as="source" select="code">
````xmd
---
props:
  version: { type: string }
---

# Release checks

<Agent name="claude">
  <Prompt as="risks">
    List the risks in {props.version}.
  </Prompt>
</Agent>

## Before you publish

In order to make sure that the release is
ready to go out, you should first check that
all of the tests have passed, and then also
check that the changelog has been updated.

## Publish

```bash exec
git push origin --tags
```

If the push fails, stop here and tell the
release channel.
````
</Let>

<Each in={[[160,36],[120,30],[72,20]]} let="size">
  <Test name={"A passage shows how its request stands at " + size.join("x")} timeout="120s">
    <TempDir>
      <File path="docs/release.md">{source}</File>
      <XMD.Repl columns={size[0]} rows={size[1]} plugins={[fixtures + "/document-passage.ts"]} waitTimeout="12s">
        {/* The document, with its first lines and the space around them */}
        <Terminal.Focus target="sidekick-composer" />
        <Terminal.Type text="Open the release checks." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="The release checks are open." />

        {/* A message Sidekick is still answering, so the passage has one ahead of it */}
        <Terminal.Focus target="sidekick-composer" />
        <Terminal.Type text="Is anything else waiting?" />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Stop Sidekick" />
        <If condition={size[0] === 72}>
          <Terminal.WaitForText text="Rounds" row={0} as="rounds" />
          <Terminal.Click at={rounds} />
        </If>
        <Terminal.WaitForText text=" 6 # Release checks" as="heading" />
        <Terminal.Screenshot name={"opened-" + size.join("x")} format="png" />

        {/* Four lines selected with the keyboard. The button covers part of the row under them. */}
        <If condition={size[0] < 160}>
          <Terminal.Scroll at={heading} delta={4} />
        </If>
        <Terminal.WaitForText text="19 check that the changelog" />
        <Terminal.WaitForText text="16 In order" as="passage" />
        <Terminal.Click at={{row: passage.row, column: passage.column + 3}} />
        {/* At 120 columns each of the four lines takes two rows */}
        <Let as="rows" value={size[0] === 120 ? [1,2,3,4,5,6,7] : [1,2,3]} />
        <Each in={rows} let="row">
          <Terminal.Key key="Shift+ArrowDown" />
        </Each>
        <Terminal.Key key="Shift+End" />
        <Terminal.WaitForText text="Ask Sidekick" as="offer" />
        <Terminal.WaitForText text="16 In order" at={passage} />
        <AssertEquals actual={offer.row} expected={passage.row + rows.length + 1} msg="the button stands in the row under the passage" />
        <Terminal.Screenshot name={"selected-" + size.join("x")} format="png" />

        {/* The instruction box */}
        <Terminal.Click at={offer} />
        <Terminal.WaitForText text="What should change?" />
        <Terminal.Type text="Make this more concise" />
        <Terminal.WaitForText text="│ Make this more concise" />
        <Terminal.Screenshot name={"instruction-" + size.join("x")} format="png" />
        <Terminal.Key key="Enter" />

        {/* Behind one message, then being answered */}
        <Terminal.WaitForText text="Waiting · 1" />
        <Terminal.WaitForText text="ahead" />
        <Terminal.Screenshot name={"waiting-" + size.join("x")} format="png" />
        <File path="reply-1">yes</File>
        <Terminal.WaitForText text=" · 2s" />
        <Terminal.WaitForText text="Asking" />
        <Terminal.Screenshot name={"asking-" + size.join("x")} format="png" />

        {/* What Sidekick changed, until the person's next edit */}
        <File path="reply-2">yes</File>
        <Terminal.WaitForText text="Sidekick changed lines 16–17" />
        <Terminal.WaitForText text="17▎is up to date." />
        <Terminal.Screenshot name={"changed-" + size.join("x")} format="png" />
        <Terminal.WaitForText text="Undo" as="undo" />
        <Terminal.Click at={undo} />
        <Terminal.WaitForText text="Sidekick changed" present={false} />
        <Terminal.WaitForText text="16 In order" as="restored" />

        {/* A reply that holds no replacement leaves the text and offers another try */}
        <Terminal.WaitForText text="Ask Sidekick" as="second" />
        <Terminal.Click at={second} />
        <Terminal.WaitForText text="What should change?" />
        <Terminal.Type text="Shorten this" />
        <Terminal.WaitForText text="│ Shorten this" />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Asking" />
        <File path="reply-3">yes</File>
        <Terminal.WaitForText text="Sidekick reply failed" />
        <Terminal.Key key="Escape" />
        <Terminal.WaitForText text="Sidekick reply failed" present={false} />
        <Terminal.WaitForText text="× Sidekick couldn't reply." />
        <Terminal.WaitForText text="Dismiss" />
        <Terminal.Screenshot name={"failed-" + size.join("x")} format="png" />

        {/* The same instruction about the same lines, which the person can change and sends */}
        <Terminal.WaitForText text="Ask again" as="again" />
        <Terminal.Click at={again} />
        <Terminal.WaitForText text="│ Shorten this" />
        <Terminal.Type text=" more" />
        <Terminal.WaitForText text="│ Shorten this more" />
        <Terminal.Screenshot name={"again-" + size.join("x")} format="png" />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Asking" />

        {/* The person changes the passage first, and chooses */}
        <Terminal.WaitForText text="16▎In order" as="working" />
        <Terminal.Click at={{row: working.row, column: working.column + 6}} />
        <Terminal.Type text="good " />
        <Terminal.WaitForText text="16▎In good order" />
        <File path="reply-4">yes</File>
        <Terminal.WaitForText text="You changed these lines" />
        <Terminal.WaitForText text="│ Check the tests." />
        <Terminal.Screenshot name={"conflict-" + size.join("x")} format="png" />
        <Terminal.WaitForText text="Use Sidekick's" as="theirs" />
        <Terminal.Click at={theirs} />
        <Terminal.WaitForText text="16▎Check the tests." as="replaced" />

        {/* Text that cannot be formatted stays, under the place that stops it */}
        <Terminal.Click at={{row: replaced.row, column: replaced.column + 3}} />
        <Terminal.Type text={"<Prompt>"} />
        <Terminal.WaitForText text="16 <Prompt>Check" />
        <Terminal.WaitForText text="Format" as="format" />
        <Terminal.Click at={format} />
        <Terminal.WaitForText text="Format: " />
        <Terminal.WaitForText text="16 <Prompt>Check the tests." />
        <Terminal.Screenshot name={"format-" + size.join("x")} format="png" />
      </XMD.Repl>
      <File path="asked-4" as="prompt" />
      <AssertEquals actual={prompt.includes("Instruction: Shorten this more")} expected={true} msg="asking again sends the restored instruction" />
    </TempDir>
  </Test>
</Each>
