<Cwd as="checkout" />

<Each in={[[160,36],[120,30],[72,20]]} let="size">
  <Test name={"A new Round is written above the Round at work at " + size.join("x")} timeout="90s">
    <TempDir>
      <Let as="numbers" value={size[1] - 1} />
      <Let as="actions" value={size[1] - 3} />
      <Let as="status" value={size[1] - (size[0] === 72 ? 4 : 5)} />
      {/* The editor's own buttons, above the running row and the divider three columns put there */}
      <Let as="editing" value={status - (size[0] === 72 ? 1 : 2)} />
      <XMD.Repl columns={size[0]} rows={size[1]}>
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text="First van" />
        <Terminal.WaitForText text="Submit" as="first" />
        <Terminal.Click at={first} />
        <Terminal.WaitForText text="1 ✓" row={numbers} as="earlier" />

        {/* Idle: the editor takes the rows a Round at work would use */}
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="New round draft" focused={true} />
        <Terminal.WaitForText text="Format" row={actions} as="idleFormat" />
        <Terminal.WaitForText text="Discard" row={actions} />
        <Terminal.WaitForText text="Submit" row={actions} />
        <Terminal.WaitForText text="└─" row={actions - 1} />
        <Terminal.WaitForText text="+ New Round" present={false} />
        <Terminal.WaitForText text="✎" present={false} />
        <Terminal.Type text={"\x60\x60\x60sh exec\nwhile [ ! -f loaded ]; do sleep 0.05; done\n\x60\x60\x60\n\nVan loaded."} />
        <Terminal.WaitForText text="Van loaded." />
        <Terminal.Screenshot name={"editing-idle-" + size.join("x")} />
        <Terminal.WaitForText text="Submit" row={actions} as="submit" />
        <Terminal.Click at={submit} />
        <Terminal.WaitForText text="● Round 2" row={status} as="title" />
        <Terminal.WaitForText text="Stop" row={actions} as="stop" />
        <Terminal.WaitForText text="Pause" row={actions} as="pause" />
        <Terminal.WaitForText text="2 ⠋" row={numbers} as="number" />
        <Terminal.WaitForText text="+ New Round" row={actions} as="open" />

        {/* At work: the draft's actions, the Round, its controls and the timeline, in that order */}
        <Terminal.Click at={open} />
        <Terminal.Type text="Second van" />
        <Terminal.WaitForText text="│ Second van" />
        <Terminal.WaitForText text="+ New Round" present={false} />
        <Terminal.WaitForText text="Format" at={{row:editing,column:idleFormat.column}} />
        <Terminal.WaitForText text="Discard" row={editing} />
        <Terminal.WaitForText text="Submit" row={editing} as="send" />
        <Terminal.WaitForText text="● Round 2" at={title} />
        <Terminal.WaitForText text="Pause" at={pause} />
        <Terminal.WaitForText text="Stop" at={stop} />
        <Terminal.WaitForText text="2 ⠋" at={number} />
        {/* Each button has one cell of fill after its text */}
        <AssertEquals actual={send.column + "Submit".length + 1} expected={stop.column + "Stop".length + 1} msg="Submit and Stop end together" />
        <Terminal.Screenshot name={"editing-running-" + size.join("x")} />

        {/* An earlier Round, and back to the same draft and caret */}
        <Terminal.Key key="ArrowLeft" />
        <Terminal.Click at={earlier} />
        <Terminal.WaitForText text="New round draft" present={false} />
        <Terminal.WaitForText text="Round 1" row={2} />
        <Terminal.WaitForText text="● Round 2" at={title} />
        <Terminal.WaitForText text="+ New Round" at={open} />
        <Terminal.WaitForText text="2 ⠋" at={number} />
        <Terminal.Screenshot name={"round-selected-" + size.join("x")} />
        <Terminal.Click at={open} />
        <Terminal.WaitForText text="│ Second van" />
        <Terminal.WaitForText text="New round draft" focused={true} />
        <Terminal.Type text="?" />
        <Terminal.WaitForText text="│ Second va?n" />
        <Terminal.Key key="Backspace" />
        <Terminal.WaitForText text="│ Second van" />

        {/* The keyboard reaches both groups, and Pause works from the editor */}
        <Terminal.Key key="Tab" />
        <Terminal.WaitForText text="Discard" focused={true} />
        <Terminal.Key key="Tab" />
        <Terminal.WaitForText text="Submit" focused={true} />
        <Terminal.Key key="ArrowRight" />
        <Terminal.WaitForText text="Pause" at={pause} focused={true} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="‖ Round 2  Pausing…" row={status} />
        <Terminal.WaitForText text="│ Second van" />
        <Terminal.Screenshot name={"editing-pausing-" + size.join("x")} />
        <File path="loaded">yes</File>
        <Terminal.WaitForText text="‖ Round 2  Paused" row={status} />
        <Terminal.WaitForText text="Resume" row={actions} focused={true} />
        <Terminal.WaitForText text="2 ‖" at={number} />
        <Terminal.Screenshot name={"editing-paused-" + size.join("x")} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="2 ✓" at={number} />

        {/* Settled: the editor takes the rows back with the draft in it */}
        <Terminal.WaitForText text="Submit" row={actions} as="ready" />
        <Terminal.WaitForText text="Stop" present={false} />
        <Terminal.WaitForText text="│ Second van" />
        <Terminal.Click at={ready} />
        <Terminal.WaitForText text="3 ✓" row={numbers} />
        <Terminal.WaitForText text="Second van" />
      </XMD.Repl>
    </TempDir>
  </Test>

  <Test name={"A question asked while a new Round is written can be answered at " + size.join("x")} timeout="60s">
    <TempDir>
      <XMD.Repl columns={size[0]} rows={size[1]}>
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text={'<Elicit as="answer"><Form.Select1 name="decision" label="decision" required><Form.Item label="go" value="go" /></Form.Select1>Load the van?</Elicit>\n\nDecision: {answer.decision}'} />
        <Terminal.WaitForText text="Submit" as="submit" />
        <Terminal.Key key="Tab" />
        <Terminal.Key key="Tab" />
        <Terminal.WaitForText text="Submit" at={submit} focused={true} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Answer" row={size[1] - 1} />
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text="Second van" />
        <Terminal.WaitForText text="│ Second van" />
        <Terminal.WaitForText text="Answer" row={size[1] - 1} as="answer" />
        <Terminal.WaitForText text="Stop" row={size[1] - 3} />
        <Terminal.Screenshot name={"editing-waiting-" + size.join("x")} />
        <Terminal.Click at={answer} />
        <Terminal.WaitForText text="Load the van?" />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="◉ go" />
        <Terminal.WaitForText text="Submit" as="send" />
        <Terminal.Click at={send} />
        <Terminal.WaitForText text="1 ✓" row={size[1] - 1} />
        <Terminal.WaitForText text="│ Second van" />
      </XMD.Repl>
    </TempDir>
  </Test>
</Each>

<Test name="The timeline keeps nine cells free while a Round is at work, and uses its whole row otherwise" timeout="90s">
  <TempDir>
    <XMD.Repl columns={160} rows={36} sidekick-agent={checkout+"/examples/repl-bench/fixtures/parcel-private.md"} expectExit={true} as="seed">
      <XMD.Repl.SidekickPrompt text="Keep the loading code private." />
      <Terminal.WaitForText text="Private loading code confirmed." />
      <Terminal.Key key="Ctrl+C" />
    </XMD.Repl>
    <Let as="home" value={seed.resume.home} />
    <Let as="location" value={seed.location} />

    ```sh exec
    deno run --allow-all --node-modules-dir=manual --cached-only --frozen --config "{checkout}/deno.json" "{checkout}/examples/repl-bench/fixtures/reopen-parcels.ts" "{home}" "{location}"
    ```

    <XMD.Repl columns={160} rows={36} resume={seed.resume} waitTimeout="20s">
      <Each in={[[160,36],[120,30],[72,20]]} let="size">
        <Terminal.Resize columns={size[0]} rows={size[1]} />
        <Terminal.WaitForText text="479 ✓" at={{row:size[1]-1,column:size[0]-6}} />
        <Terminal.Screenshot name={"timeline-idle-" + size.join("x")} />
      </Each>
      <Repl.Focus.Draft />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="479 ✓" at={{row:19,column:66}} />
      <Terminal.Type text={"\x60\x60\x60sh exec\nwhile [ ! -f loaded ]; do sleep 0.05; done\n\x60\x60\x60"} />
      <Terminal.WaitForText text="Submit" as="submit" />
      <Terminal.Click at={submit} />
      <Terminal.WaitForText text="● Round 480" />
      <Repl.Focus.Draft />
      <Terminal.Key key="Enter" />
      <Terminal.Type text="Next van" />
      <Each in={[[72,20],[120,30],[160,36]]} let="size">
        <Terminal.Resize columns={size[0]} rows={size[1]} />
        <Terminal.WaitForText text="│ Next van" />
        <Terminal.WaitForText text="480 ⠋" at={{row:size[1]-1,column:size[0]-15}} endOfLine={true} />
        <Terminal.WaitForText text="Stop" row={size[1] - 3} />
        <Terminal.Screenshot name={"timeline-running-" + size.join("x")} />
      </Each>
      <File path="loaded">yes</File>
      <Terminal.WaitForText text="480 ✓" at={{row:35,column:154}} />
      <Terminal.WaitForText text="│ Next van" />
    </XMD.Repl>
  </TempDir>
</Test>
