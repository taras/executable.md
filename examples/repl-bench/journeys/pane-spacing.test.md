<Cwd as="checkout" />

<Each in={[[160,36],[120,30],[72,20]]} let="size">
  <Test name={"Dividers stand under the headings, above the running row and above the timeline at " + size.join("x")} timeout="90s">
    <Let as="last" value={size[1] - 1} />
    <Let as="narrow" value={size[0] === 72} />
    <Let as="heading" value={2} />
    <XMD.Repl columns={size[0]} rows={size[1]} waitTimeout="15s">
      <If condition={narrow}>
        <Terminal.WaitForText text="Rounds" row={0} as="rounds" />
        <Terminal.Click at={rounds} />
      </If>
      <Terminal.WaitForText text="No Round yet" row={heading} as="emptyTitle" />
      <Terminal.WaitForText text="› No Round yet" row={heading} present={false} />
      <Terminal.WaitForText text="────" at={{row:heading + 1,column:0}} />
      <Terminal.WaitForText text={"─".repeat(size[0])} at={{row:last - 1,column:0}} />
      <Terminal.Screenshot name={"empty-" + size.join("x")} />

      {/* The editor's title has a divider too */}
      <Repl.Focus.Draft />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="New round draft" focused={true} as="title" />
      <AssertEquals actual={title.row} expected={heading} />
      <Terminal.WaitForText text="────────" at={{row:heading + 1,column:title.column}} />
      <Terminal.Screenshot name={"editor-" + size.join("x")} />
      <Terminal.Type text={'<Elicit as="answer"><Form.Select1 name="decision" label="decision" required><Form.Item label="go" value="go" /><Form.Item label="wait" value="wait" /></Form.Select1>Load the van?</Elicit>\n\nDecision: {answer.decision}'} />
      <Terminal.WaitForText text="Submit" as="submit" />
      <Terminal.Click at={submit} />

      {/* A running Round: its row between a divider and a blank row where three columns are shown */}
      <Terminal.WaitForText text="Answer" at={{row:last,column:size[0] - 8}} endOfLine={true} />
      <Terminal.WaitForText text="Stop" as="stop" />
      <Terminal.WaitForText text="? Round 1" row={narrow ? last - 3 : last - 4} as="running" />
      <AssertEquals actual={stop.row} expected={last - 2} />
      <If condition={!narrow}>
        <Terminal.WaitForText text="────────" at={{row:running.row - 1,column:running.column}} />
        <Terminal.WaitForText text="Stop" row={running.row + 1} present={false} />
      </If>
      <Terminal.WaitForText text="1 ?" at={{row:last,column:1}} />
      <Terminal.Screenshot name={"waiting-" + size.join("x")} />

      {/* The question's heading stands on the heading row, with the running row still in view */}
      <Terminal.Click at={{row:last,column:size[0] - 6}} />
      <Terminal.WaitForText text="Round 1 asks" row={heading} />
      <Terminal.WaitForText text="○ go" as="go" />
      <If condition={!narrow}>
        <Terminal.WaitForText text="? Round 1" at={running} />
        <Terminal.WaitForText text="────────" at={{row:running.row - 1,column:running.column}} />
      </If>
      <Terminal.Screenshot name={"question-" + size.join("x")} />
      <Terminal.Click at={go} />
      <Terminal.WaitForText text="◉ go" />
      <Terminal.WaitForText text="Submit to Round 1" as="send" />
      <Terminal.Click at={send} />

      {/* A finished Round: Source under the title's divider, Output under its own heading on the divider below */}
      <Terminal.WaitForText text="Round 1" at={emptyTitle} />
      <Terminal.WaitForText text="› Round 1" row={heading} present={false} />
      <Terminal.WaitForText text="Source" row={heading} present={false} />
      <Terminal.WaitForText text="Output" row={heading} present={false} />
      <Terminal.WaitForText text="────────" at={{row:heading + 1,column:emptyTitle.column}} />
      <Terminal.WaitForText text="<Elicit" row={heading + 2} />
      <Terminal.WaitForText text="Output ──" column={emptyTitle.column} as="output" />
      <Terminal.WaitForText text="Decision: go" at={{row:output.row + 1,column:output.column}} />
      <Terminal.WaitForText text="1 ✓" at={{row:last,column:1}} />
      <Terminal.Screenshot name={"output-" + size.join("x")} />
      <Terminal.WaitForText text="van?</Elicit>" />
      <Terminal.Screenshot name={"source-" + size.join("x")} />

      {/* Bindings, which a narrow screen has no tab for, names the Round */}
      <If condition={!narrow}>
        <Terminal.WaitForText text="Bindings" row={heading} as="bindings" />
        <Terminal.Click at={bindings} />
        <Terminal.WaitForText text="Round 1 input" />
        <Terminal.WaitForText text="entry-1" present={false} />
        <Terminal.WaitForText text="━━━━━━━━" at={{row:heading + 1,column:bindings.column}} />
        <Terminal.Screenshot name={"bindings-" + size.join("x")} />
      </If>
    </XMD.Repl>
  </Test>
</Each>
