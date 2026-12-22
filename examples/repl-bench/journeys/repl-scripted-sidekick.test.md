<Test name="a scripted Sidekick submits an entry and acknowledges its output" timeout="60s">
  <ReplBench scenario="examples/repl-bench/fixtures/repl-scripted-sidekick.md" expectExit={true} as="closed">
    <ReplBench.SidekickPrompt text="Run the fixture entry." as="exchange" />
    <AssertEquals actual={exchange.ending.joined} expected={true} />
    <AssertEquals actual={exchange.ending.outcome} expected="completed" />
    <AssertStringIncludes actual={exchange.output} expected="Scripted Sidekick received the entry result." />

    <ReplBench.EntryOutput entry={1} as="entry" />
    <AssertEquals actual={entry.status} expected="completed" />
    <AssertStringIncludes actual={entry.text} expected="Fixture entry ran." />
    <ReplBench.WaitForText text="1 Live ✓" />
    <ReplBench.WaitForText text="XMD REPL" row={0} endOfLine={true} />
    <ReplBench.Key key="Ctrl+C" />
  </ReplBench>
  <AssertEquals actual={closed.exitCode} expected={0} />
</Test>

<Test name="Sidekick receives two reads in admission order" timeout="60s">
  <ReplBench scenario="examples/repl-bench/fixtures/repl-sidekick-ordered-reads.md" expectExit={true} as="closed">
    <ReplBench.SidekickPrompt text="What should I know?" as="exchange" />
    <AssertEquals actual={exchange.ending.joined} expected={true} />
    <AssertStringIncludes actual={exchange.output} expected="Read both." />
    <ReplBench.Key key="Ctrl+C" />
  </ReplBench>
  <AssertEquals actual={closed.exitCode} expected={0} />
</Test>

<Test name="A held Sidekick answer keeps its value while History reads an earlier Round" timeout="120s">
  <ReplBench scenario="examples/repl-bench/fixtures/repl-sidekick-held-history.md" columns={120} rows={30}>
    <Each in={[0,1,2,3,4,5,6,7,8,9,10,11]} let="index">
      <Repl.Focus.Draft />
      <ReplBench.Key key="Enter" />
      <Let as="source" value={index===11 ? Array.from({length:70},(_,row)=>"Bg row "+row).join("\n") : '<Let as="history'+index+'" value={'+index+'} />'} />
      <ReplBench.Type text={source} />
      <ReplBench.WaitForText text={index===11 ? "Bg row 69" : "value={"+index+"}"} />
      <ReplBench.Key key="Tab" />
      <ReplBench.Key key="Tab" />
      <ReplBench.WaitForText text="Submit" focused={true} />
      <ReplBench.Key key="Enter" />
      <ReplBench.WaitForText text={(index+1)+" Live ✓"} />
      <ReplBench.WaitForText text="XMD REPL" row={0} endOfLine={true} />
    </Each>

    <ReplBench.Focus target="sidekick-composer" />
    <ReplBench.Type text="question" />
    <ReplBench.Region name="sidekick-composer">
      <ReplBench.WaitForText text="question" />
    </ReplBench.Region>
    <ReplBench.Key key="Enter" />
    <ReplBench.WaitForText text="[answer sidekick]" timeout="30s" />
    <Repl.Sidekick.OpenAnswer />
    <ReplBench.Type text="held-value" />
    <ReplBench.WaitForText text="held-value" />
    <ReplBench.Key key="ArrowLeft" />
    <ReplBench.WaitForText text="Bg row 0" as="background" />
    <ReplBench.Scroll delta={1} at={background} />
    <ReplBench.Key key="Tab" />
    <ReplBench.WaitForText text="[submit]" focused={true} />
    <ReplBench.WaitForText text="Bg row 0" at={background} />
    <ReplBench.WaitForText text="held-value" />
    <ReplBench.WaitForText text="Round 12" row={29} present={false} />

    <ReplBench.Key key="Escape" />
    <ReplBench.WaitForText text="[submit]" present={false} />
    <ReplBench.WaitForText text="Round 12" row={29} />
    <ReplBench.WaitForText text=" 1 ✓" row={29} as="olderRound" />
    <ReplBench.Click at={{row:olderRound.row,column:olderRound.column+1}} />
    <ReplBench.WaitForText text="Round 1" focused={true} row={29} />
    <ReplBench.WaitForText text="12 Live" row={29} as="live" />
    <ReplBench.SidekickStatus as="sidekick" />
    <AssertEquals actual={sidekick.messages.length} expected={2} />
    <AssertEquals actual={sidekick.canonical[0].attempted.length} expected={1} />
    <AssertEquals actual={sidekick.questionPending} expected={true} />

    <ReplBench.Click at={live} />
    <ReplBench.WaitForText text="12 Live" focused={true} row={29} />
    <Repl.Sidekick.OpenAnswer />
    <ReplBench.WaitForText text="= held-value" focused={true} />
  </ReplBench>
</Test>
