<Test name="written Markdown formats the chat and the entry Output and keeps the retained text" timeout="120s">
  <Terminal columns={160} rows={36}>
    <ReplBench scenario="examples/repl-bench/fixtures/repl-sidekick-markdown.md" expectExit={true} as="closed">
      <ReplBench.SidekickPrompt text="Show the Markdown fixture." as="exchange" />
      <AssertEquals actual={exchange.ending.joined} expected={true} />
      <AssertStringIncludes actual={exchange.output} expected="Markdown fixture receipt read." />
      <ReplBench.WaitForText text="1 ✓" />
      <ReplBench.WaitForText text="XMD REPL    ←  →" row={0} endOfLine={true} />

      <ReplBench.EntryOutput entry={1} as="entry" />
      <AssertEquals actual={entry.status} expected="completed" />
      <AssertStringIncludes actual={entry.text} expected="[entry fixture label](https://e.test/e) plain" />
      <AssertStringIncludes actual={entry.text} expected="**entry strong** plain" />
      <AssertStringIncludes actual={entry.text} expected="```text" />

      <ReplBench.WaitForText text="Entry fixture heading" bold={true} />
      <ReplBench.WaitForText text="entry strong plain" bold={true} />
      <ReplBench.WaitForText text="entry fixture label" />
      <ReplBench.WaitForText text="(https://e.test/e)" />
      <ReplBench.WaitForText text="3. [x] entry task step" />
      <ReplBench.WaitForText text={entry.text.match(/^[ \t]*entry fence indent/m)[0]} />
      <ReplBench.WaitForText text="Entry fixture end." />

      <ReplBench.WaitForText text="[S] Markdown fixture receipt read." as="receipt" />
      <ReplBench.Scroll delta={-30} at={receipt} />
      <ReplBench.WaitForText text="Sidekick fixture heading" bold={true} />
      <ReplBench.WaitForText text="sidekick strong plain" bold={true} />
      <ReplBench.WaitForText text="sidekick fixture label" />
      <ReplBench.WaitForText text="(https://example.test/sidekick-target)" />
      <ReplBench.WaitForText text="• sidekick first item" />
      <ReplBench.WaitForText text="• [ ] sidekick task item" />
      <ReplBench.Scroll delta={2} at={receipt} />
      <ReplBench.WaitForText text="Sidekick fixture end." />

      <ReplBench.Resize columns={72} rows={20} />
      <ReplBench.WaitForText text="Sidekick" row={0} />
      <ReplBench.Key key="Ctrl+C" />
    </ReplBench>
    <AssertEquals actual={closed.exitCode} expected={0} />

    <ReplBench resume={closed.resume} expectExit={true} as="reopened">
      <ReplBench.Region name="sidekick-composer" focused={true}>
        <ReplBench.WaitForText text="Send sidekick a message" />
      </ReplBench.Region>
      <ReplBench.Screenshot name="markdown-reopen-composer" />

      <ReplBench.WaitForText text="Rounds" row={0} as="roundsTab" />
      <ReplBench.Click at={roundsTab} />
      <ReplBench.WaitForText text="Rounds" bold={true} row={0} />
      <ReplBench.WaitForText text="Round 1" row={2} />
      <ReplBench.WaitForText text="Entry fixture heading" />
      <ReplBench.WaitForText text="fixture heading" bold={true} />
      <ReplBench.WaitForText text="entry strong plain" bold={true} />
      <ReplBench.Screenshot name="markdown-reopen-output" />
      <ReplBench.Key key="Ctrl+C" />
    </ReplBench>
    <AssertEquals actual={reopened.exitCode} expected={0} />
  </Terminal>
</Test>
