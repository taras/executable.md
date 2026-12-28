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
        {/* The opening reply can appear as a preview while Stop Sidekick is still visible. */}
        <Terminal.WaitForText text="Stop Sidekick" present={false} />

        {/* A message Sidekick is still answering, so the passage has one ahead of it */}
        <Terminal.Focus target="sidekick-composer" />
        <Terminal.Type text="Is anything else waiting?" />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Stop Sidekick" />
        <If condition={size[0] === 72}>
          <Repl.Focus.SurfaceBar />
          <Terminal.WaitForText text="Sessions" row={0} focused={true} />
          <Terminal.Key key="ArrowRight" />
          <Terminal.WaitForText text="Rounds" row={0} focused={true} />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Rounds" row={0} bold={true} />
        </If>
        <Terminal.WaitForText text=" 6 # Release checks" as="heading" />
        <Terminal.Screenshot name={"opened-" + size.join("x")} />

        {/* Four lines selected with the keyboard. The button covers part of the row under them. */}
        <If condition={size[0] < 160}>
          <Terminal.Scroll at={heading} delta={4} />
        </If>
        <Terminal.WaitForText text="19 check that the changelog" />
        <Terminal.WaitForText text="16 In order" as="passage" />
        <Terminal.Click at={{row: passage.row, column: passage.column + 3}} />
        <Terminal.WaitForText text="Copy #L16" />
        {/* At 120 columns each of the four lines takes two rows */}
        <Let as="rows" value={size[0] === 120 ? [1,2,3,4,5,6,7] : [1,2,3]} />
        <Each in={rows} let="row">
          <Terminal.Key key="Shift+ArrowDown" />
        </Each>
        <Terminal.Key key="Shift+End" />
        <Terminal.WaitForText text="Change" as="offer" />
        <Terminal.WaitForText text="16 In order" at={passage} />
        <AssertEquals actual={offer.row} expected={passage.row + rows.length + 1} msg="the button stands in the row under the passage" />
        <Terminal.Screenshot name={"selected-" + size.join("x")} />

        {/* The instruction box */}
        <Terminal.Click at={offer} />
        <Terminal.WaitForText text="What should change?" />
        <Terminal.Type text="Make this more concise" />
        <Terminal.WaitForText text="│ Make this more concise" />
        <Terminal.Screenshot name={"instruction-" + size.join("x")} />
        <Terminal.Key key="Enter" />

        {/* Behind one message, then being answered */}
        <Terminal.WaitForText text="Waiting · 1" />
        <Terminal.WaitForText text="ahead" />
        <Terminal.Screenshot name={"waiting-" + size.join("x")} />
        <File path="reply-1">yes</File>
        <Terminal.WaitForText text=" · 2s" />
        <Terminal.WaitForText text="Changing" />
        <Terminal.Screenshot name={"changing-" + size.join("x")} />

        {/* What Sidekick changed, until the person's next edit */}
        <File path="reply-2">yes</File>
        <Terminal.WaitForText text="Sidekick changed lines 16–17" />
        <Terminal.WaitForText text="17▎is up to date." />
        <Terminal.Screenshot name={"changed-" + size.join("x")} />
        <Terminal.WaitForText text="Undo" as="undo" />
        <Terminal.Click at={undo} />
        <Terminal.WaitForText text="Sidekick changed" present={false} />
        <Terminal.WaitForText text="16 In order" as="restored" />

        {/* A reply that holds no replacement leaves the text and offers another try */}
        <Terminal.WaitForText text="Change" as="second" />
        <Terminal.Click at={second} />
        <Terminal.WaitForText text="What should change?" />
        <Terminal.Type text="Shorten this" />
        <Terminal.WaitForText text="│ Shorten this" />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Changing" />
        <File path="reply-3">yes</File>
        {/* The conversation says it too: inline beside the document, or marked behind it */}
        <If condition={size[0] === 72}>
          <Terminal.WaitForText text="Sidekick ×" row={0} />
          <Else>
            <Terminal.WaitForText text="↳ × Sidekick reply failed" />
          </Else>
        </If>
        <Terminal.WaitForText text="Click X or press Esc" present={false} />
        <Terminal.WaitForText text="× Sidekick couldn't reply." />
        <Terminal.WaitForText text="Dismiss" />
        <Terminal.Screenshot name={"failed-" + size.join("x")} />

        {/* The same instruction about the same lines, which the person can change and sends */}
        <Terminal.WaitForText text="Try again" as="again" />
        <Terminal.Click at={again} />
        <Terminal.WaitForText text="│ Shorten this" />
        <Terminal.Type text=" more" />
        <Terminal.WaitForText text="│ Shorten this more" />
        <Terminal.Screenshot name={"again-" + size.join("x")} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Changing" />

        {/* The person changes the passage first, and chooses */}
        <Terminal.WaitForText text="16▎In order" as="working" />
        <Terminal.Click at={{row: working.row, column: working.column + 6}} />
        <Terminal.Type text="good " />
        <Terminal.WaitForText text="16▎In good order" />
        <File path="reply-4">yes</File>
        <Terminal.WaitForText text="You changed these lines" />
        <Terminal.WaitForText text="│ Check the tests." />
        <Terminal.Screenshot name={"conflict-" + size.join("x")} />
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
        <Terminal.Screenshot name={"format-" + size.join("x")} />

        {/* Ask about the live selection and read the answer in Sidekick */}
        <Terminal.WaitForText text="16 <Prompt>Check" as="questionLine" />
        <Terminal.Click at={{row: questionLine.row, column: questionLine.column + 3}} />
        <Terminal.WaitForText text="Copy #L16" />
        <Terminal.Key key="Shift+End" />
        <Terminal.WaitForText text="Ask" as="ask" />
        <Terminal.Click at={ask} />
        <Terminal.WaitForText text="What do you want to know?" />
        <Terminal.Type text="Why is this check here?" />
        <Terminal.WaitForText text="│ Why is this check here?" />
        <Terminal.Screenshot name={"question-" + size.join("x")} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Stop Sidekick" />
        <File path="reply-5">yes</File>
        <Terminal.WaitForText text="It confirms the release is ready" />
        <Terminal.Screenshot name={"answer-" + size.join("x")} />
      </XMD.Repl>
      <File path="asked-4" as="prompt" />
      <AssertEquals actual={prompt.includes("Instruction:\nShorten this more")} expected={true} msg="trying again sends the restored instruction" />
      <File path="asked-5" as="questionPrompt" />
      <AssertEquals actual={questionPrompt.includes("Question:\nWhy is this check here?")} expected={true} msg="Ask sends the question" />
    </TempDir>
  </Test>
</Each>
