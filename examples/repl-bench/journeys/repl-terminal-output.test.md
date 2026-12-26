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
      <Terminal.WaitForText text="界      VALUE" as="table" />
      <Terminal.WaitForText text="job done" row={table.row+1} />
      <Terminal.WaitForText text="passed" row={table.row+2} />
      <Terminal.WaitForText text="Before" row={table.row-2} />
      <Terminal.WaitForText text="A literal example: \x1b[31m." row={table.row+4} />
      <Terminal.WaitForText text="After" row={table.row+6} />
      <Terminal.WaitForText text="job 90%" present={false} />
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
      <Terminal.WaitForText text="界      VALUE" as="table" />
      <Terminal.WaitForText text="job done" row={table.row+1} />
      <Terminal.WaitForText text="passed" row={table.row+2} />
      <Terminal.WaitForText text="A literal example: \x1b[31m." row={table.row+4} />
      <Terminal.WaitForText text="job 90%" present={false} />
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
    <Terminal.WaitForText text="Heading stays" as="heading" />
    <Terminal.WaitForText text="fresh output" as="fresh" />
    <Terminal.WaitForText text="Footer stays" as="footer" />
    <AssertEquals actual={heading.row < fresh.row && fresh.row < footer.row} expected={true} />
    <Terminal.Screenshot name="terminal-output-cleared" />
  </ReplBench>
</Test>
