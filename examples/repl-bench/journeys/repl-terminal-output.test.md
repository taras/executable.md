<Let as="mixed" select="code">
~~~~xmd
```sh exec as="captured"
printf '界\tVALUE\njob 10%%\rjob 90%%\rjob done\033[K\n\033[1;32mpassed\033[0m\n'
```
<Output>
**Before**

{captured.stdout}{captured.stderr}

A literal example: `\x1b[31m`.

**After**
</Output>
~~~~
</Let>

<Let as="cleared" select="code">
~~~~xmd
```sh exec as="captured"
printf 'old\n\033[2J\033[Hfresh output\n'
```
<Output>
**Heading stays**

{captured.stdout}

**Footer stays**
</Output>
~~~~
</Let>

<Test name="Command text in Round Output reads as a terminal shows it, live and reopened" timeout="90s">
  <Terminal columns={160} rows={36}>
    <ReplBench scenario="examples/repl-bench/fixtures/repl-sidekick-markdown.md" expectExit={true} as="closed">
      <Repl.Focus.Draft />
      <Terminal.Key key="Enter" />
      <Terminal.Type text={mixed.trimEnd()} />
      <Terminal.WaitForText text="Submit" as="submit" />
      <Terminal.Click at={submit} />
      <Terminal.WaitForText text="1 ✓" />
      {/* Source keeps the command as written; Output shows what a terminal would. */}
      <Terminal.WaitForText text="Output ──" as="output" />
      <Terminal.WaitForText text="界      VALUE" column={output.column} as="table" />
      <Terminal.WaitForText text="job done" at={{row:table.row+1,column:output.column}} />
      <Terminal.WaitForText text="passed" at={{row:table.row+2,column:output.column}} />
      <Terminal.WaitForText text="Before" at={{row:table.row-2,column:output.column}} />
      <Terminal.WaitForText text="A literal example: \x1b[31m." at={{row:table.row+4,column:output.column}} />
      <Terminal.WaitForText text="After" at={{row:table.row+6,column:output.column}} />
      <AssertEquals actual={table.row > output.row} expected={true} />
      <Each in={Array.from({length:9}, (_, i) => table.row - 2 + i)} let="outputRow">
        <Terminal.WaitForText text="job 90%" row={outputRow} present={false} />
      </Each>
      <Terminal.WaitForText text="\x09" present={false} />
      <Terminal.WaitForText text="\x0d" present={false} />
      <Terminal.Screenshot name="terminal-output-live" />

      {/* The recorded Output keeps the bytes the command wrote */}
      <ReplBench.EntryOutput entry={1} as="entry" />
      <AssertStringIncludes actual={entry.text} expected={"界\tVALUE\njob 10%\rjob 90%\rjob done\u001b[K"} />
      <Terminal.Key key="Ctrl+C" />
    </ReplBench>
    <AssertEquals actual={closed.exitCode} expected={0} />

    <ReplBench resume={closed.resume}>
      <Terminal.WaitForText text="1 ✓" />
      <Terminal.WaitForText text="Output ──" as="output" />
      <Terminal.WaitForText text="界      VALUE" column={output.column} as="table" />
      <Terminal.WaitForText text="job done" at={{row:table.row+1,column:output.column}} />
      <Terminal.WaitForText text="passed" at={{row:table.row+2,column:output.column}} />
      <Terminal.WaitForText text="A literal example: \x1b[31m." at={{row:table.row+4,column:output.column}} />
      <Each in={Array.from({length:9}, (_, i) => table.row - 2 + i)} let="outputRow">
        <Terminal.WaitForText text="job 90%" row={outputRow} present={false} />
      </Each>
      <Terminal.WaitForText text="\x09" present={false} />
      <Terminal.WaitForText text="\x0d" present={false} />
      <Terminal.Screenshot name="terminal-output-reopened" />
    </ReplBench>
  </Terminal>
</Test>

<Test name="A command that clears its screen leaves the Output around it" timeout="60s">
  <ReplBench columns={160} rows={36}>
    <Repl.Focus.Draft />
    <Terminal.Key key="Enter" />
    <Terminal.Type text={cleared.trimEnd()} />
    <Terminal.WaitForText text="Submit" as="submit" />
    <Terminal.Click at={submit} />
    <Terminal.WaitForText text="1 ✓" />
    {/* Source writes the same words; Output's own column holds them around the command's text. */}
    <Terminal.WaitForText text="Output ──" as="output" />
    <Terminal.WaitForText text="Heading stays" column={output.column} as="heading" />
    <Terminal.WaitForText text="fresh output" column={output.column} as="fresh" />
    <Terminal.WaitForText text="Footer stays" column={output.column} as="footer" />
    <AssertEquals actual={output.row < heading.row && heading.row < fresh.row && fresh.row < footer.row} expected={true} />
    <Terminal.Screenshot name="terminal-output-cleared" />
  </ReplBench>
</Test>
