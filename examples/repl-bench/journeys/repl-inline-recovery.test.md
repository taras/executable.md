<Test name="a saved Sidekick answer stays readable and ordinary Message continues after Stop" timeout="120s">
  <ReplBench scenario="examples/repl-bench/fixtures/repl-sidekick-stopped-answer.md" columns={160} rows={36} waitTimeout="30s" expectExit={true} as="closed">
    <Repl.Focus.Draft />
    <Repl.Sidekick.Activate />
    <ReplBench.Type text="Ask me to save a decision." />
    <ReplBench.WaitForText text="Ask me to save a decision." />
    <ReplBench.Key key="Enter" />
    <Repl.Sidekick.OpenAnswer />
    <ReplBench.WaitForText text="○ keep-answer" focused={true} />
    <ReplBench.Key key="Enter" />
    <ReplBench.WaitForText text="◉ keep-answer" focused={true} />
    <ReplBench.Key key="Tab" />
    <ReplBench.WaitForText text="Submit to Sidekick" focused={true} />
    <ReplBench.Key key="Enter" />
    <ReplBench.WaitForText text="Answer Sidekick" present={false} />
    <ReplBench.WaitForText text="Automatic feedback · generating" />
    <ReplBench.Focus target="sidekick-composer" />
    <Each in={["Stop Sidekick","Enqueue","∞","scripted"]} let="control">
      <ReplBench.Key key="Alt+ArrowUp" />
      <ReplBench.WaitForText text={control} focused={true} bold={true} />
    </Each>
    <Each in={["∞","Enqueue","Stop Sidekick"]} let="control">
      <ReplBench.Key key="Alt+ArrowDown" />
      <ReplBench.WaitForText text={control} focused={true} bold={true} />
    </Each>
    <ReplBench.Key key="Enter" />
    <ReplBench.WaitForText text="Stop Sidekick" present={false} />
    <ReplBench.WaitForText text="Feedback receipt unknown." timeout="10s" />
    <ReplBench.SidekickStatus as="before" />
    <ReplBench.Resize columns={72} rows={20} />
    <ReplBench.WaitForText text="Feedback receipt unknown." />
    <ReplBench.WaitForText text="Retained chat row 01." present={false} />
    <ReplBench.Focus target="sidekick-composer" />
    <ReplBench.Type text="RECOVERY-1269-FRES" />
    <ReplBench.Type text="H" />
    <ReplBench.Region name="sidekick-composer">
      <ReplBench.WaitForText text="RECOVERY-1269-FRESH" />
    </ReplBench.Region>
    <ReplBench.Key key="Enter" />
    <ReplBench.WaitForText text="Fresh instruction reached the same chat." />
    <ReplBench.WaitForText text="Feedback receipt unknown." />
    <ReplBench.WaitForText text="Stop Sidekick" present={false} />
    <ReplBench.SidekickStatus as="after" />
    <AssertEquals actual={after.conversation} expected={before.conversation} />
    <AssertEquals actual={after.messages.length} expected={before.messages.length + 1} />
    <AssertEquals actual={after.canonical[0].completed.length} expected={before.canonical[0].completed.length + 1} />
    <AssertEquals actual={after.canonical[0].attempted.length} expected={before.canonical[0].attempted.length + 1} />
    <AssertEquals actual={after.entries} expected={before.entries} />
    <AssertEquals actual={after.questionPending} expected={false} />
    <ReplBench.Focus target="sidekick-composer" />
    <ReplBench.Key key="Ctrl+C" />
  </ReplBench>
  <AssertEquals actual={closed.exitCode} expected={0} />
</Test>
