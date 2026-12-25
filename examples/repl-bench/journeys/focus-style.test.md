<Cwd as="checkout" />

<Each in={[[160,36],[120,30],[72,20]]} let="size">
  <Test name={"Focus looks different from the open tab, the current row and the current Round at " + size.join("x")} timeout="90s">
    <Let as="last" value={size[1] - 1} />
    <Let as="tabs" value={2} />
    <Let as="answer" value={{row:size[1]-1,column:size[0]-8}} />
    <XMD.Repl columns={size[0]} rows={size[1]} waitTimeout="15s">
      <Repl.Focus.Draft />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="New round draft" focused={true} />
      <Terminal.Screenshot name={"editor-focused-" + size.join("x")} />
      <Terminal.Type text={'<Elicit as="answer"><Form.Select1 name="decision" label="decision" required><Form.Item label="go" value="go" /><Form.Item label="wait" value="wait" /></Form.Select1><Form.Input name="note" label="note" />Load the van?</Elicit>\n\nDecision: {answer.decision}'} />
      <Terminal.WaitForText text="Submit" as="submit" />
      <Terminal.Click at={submit} />

      {/* The button that opens the question, before focus reaches it and after */}
      <Terminal.WaitForText text="Answer" at={answer} endOfLine={true} />
      <Repl.Focus.History />
      <Terminal.WaitForText text="1 " at={{row:last,column:1}} focused={true} />
      <Terminal.Screenshot name={"number-focused-" + size.join("x")} />
      <Terminal.Key key="Tab" />
      <Terminal.WaitForText text="Answer" at={answer} focused={true} />
      <Terminal.WaitForText text="1 " at={{row:last,column:1}} bold={true} />
      <Terminal.Screenshot name={"answer-focused-" + size.join("x")} />

      {/* The form: an option, the line text is typed on, and a button */}
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="○ go" focused={true} as="option" />
      <Terminal.WaitForText text="▎" at={{row:option.row,column:option.column - 1}} />
      <Terminal.Screenshot name={"option-focused-" + size.join("x")} />
      <Terminal.Type text=" " />
      <Terminal.WaitForText text="◉ go" at={option} focused={true} />
      <Terminal.Key key="Alt+ArrowDown" />
      <Terminal.WaitForText text="○ wait" focused={true} />
      <Terminal.WaitForText text="◉ go" at={option} />
      <Terminal.Screenshot name={"option-chosen-" + size.join("x")} />
      <Terminal.Key key="Alt+ArrowDown" />
      <Terminal.Key key="Alt+ArrowDown" />
      <Terminal.WaitForText text="▎" focused={true} as="line" />
      <AssertEquals actual={line.column} expected={option.column} />
      <Terminal.Type text="Bay six" />
      <Terminal.WaitForText text="▎ Bay six" at={line} focused={true} />
      <Terminal.Screenshot name={"field-focused-" + size.join("x")} />
      <Terminal.Key key="Tab" />
      <Terminal.WaitForText text="Submit to Round 1" focused={true} />
      <Terminal.Screenshot name={"button-focused-" + size.join("x")} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="Decision: go" />
      <Terminal.WaitForText text="1 ✓" at={{row:last,column:1}} />

      {/* A tab that is open keeps its line whether or not it holds focus, and an other one has none */}
      <Repl.Focus.Transcript />
      <Terminal.WaitForText text="Transcript" row={tabs} as="transcript" />
      <If condition={size[0] === 72}>
        <Terminal.Key key="Tab" />
        <Terminal.WaitForText text="Sessions" row={tabs} focused={true} />
        <Terminal.Key key="ArrowRight" />
        <Else>
          <Terminal.Click at={transcript} />
        </Else>
      </If>
      <Terminal.WaitForText text="Transcript" row={tabs} focused={true} as="open" />
      <Terminal.WaitForText text="━━━━━━━━━━" at={{row:open.row + 1,column:open.column}} />
      <Terminal.Screenshot name={"open-tab-focused-" + size.join("x")} />
      <Terminal.Key key="ArrowLeft" />
      <Terminal.WaitForText text="Sessions" row={tabs} focused={true} as="other" />
      <Terminal.WaitForText text="Transcript" at={open} bold={true} />
      <Terminal.WaitForText text="━━━━━━━━━━" at={{row:open.row + 1,column:open.column}} />
      <Terminal.WaitForText text="━" at={{row:open.row + 1,column:other.column}} present={false} />
      <Terminal.Screenshot name={"other-tab-focused-" + size.join("x")} />

      {/* A message box shows focus with its edge and caret, and its hint stays where it was */}
      <If condition={size[0] === 72}>
        <Terminal.WaitForText text="Sidekick" row={0} as="view" />
        <Terminal.Click at={view} />
      </If>
      <Terminal.WaitForText text="Send sidekick a message" as="hint" />
      <Repl.Focus.Message />
      <Terminal.Region name="sidekick-composer" focused={true}>
        <Terminal.WaitForText text="Send sidekick a message" at={hint} />
      </Terminal.Region>
      <Terminal.Screenshot name={"message-focused-" + size.join("x")} />
    </XMD.Repl>
  </Test>
</Each>

<Each in={[[160,36],[120,30],[72,20]]} let="size">
  <Test name={"With NO_COLOR the focused label is underlined and nothing moves at " + size.join("x")} timeout="90s">
    <Let as="last" value={size[1] - 1} />
    <Let as="tabs" value={2} />
    <Let as="answer" value={{row:size[1]-1,column:size[0]-8}} />
    <XMD.Repl columns={size[0]} rows={size[1]} noColor={true} waitTimeout="15s">
      <Repl.Focus.Draft />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="New round draft" focused={true} />
      <Terminal.Type text={'<Elicit as="answer"><Form.Select1 name="decision" label="decision" required><Form.Item label="go" value="go" /><Form.Item label="wait" value="wait" /></Form.Select1><Form.Input name="note" label="note" />Load the van?</Elicit>\n\nDecision: {answer.decision}'} />
      <Terminal.WaitForText text="Submit" as="submit" />
      <Terminal.Click at={submit} />
      <Terminal.WaitForText text="Answer" at={answer} endOfLine={true} />
      <Repl.Focus.History />
      <Terminal.WaitForText text="1 " at={{row:last,column:1}} focused={true} />
      <Terminal.Key key="Tab" />
      <Terminal.WaitForText text="Answer" at={answer} focused={true} bold={true} />
      <Terminal.Screenshot name={"no-color-answer-" + size.join("x")} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="○ go" focused={true} bold={true} as="option" />
      <Terminal.WaitForText text="▎" at={{row:option.row,column:option.column - 1}} />
      <Terminal.Screenshot name={"no-color-option-" + size.join("x")} />
      <Terminal.Key key="Escape" />
      <Terminal.WaitForText text="Submit to " present={false} />
      <Repl.Focus.Transcript />
      <Terminal.WaitForText text="Transcript" row={tabs} as="transcript" />
      <If condition={size[0] === 72}>
        <Terminal.Key key="Tab" />
        <Terminal.WaitForText text="Sessions" row={tabs} focused={true} />
        <Terminal.Key key="ArrowRight" />
        <Else>
          <Terminal.Click at={transcript} />
        </Else>
      </If>
      <Terminal.WaitForText text="Transcript" row={tabs} focused={true} bold={true} as="open" />
      <Terminal.WaitForText text="━━━━━━━━━━" at={{row:open.row + 1,column:open.column}} />
      <Terminal.Key key="ArrowLeft" />
      <Terminal.WaitForText text="Sessions" row={tabs} focused={true} bold={true} />
      <Terminal.WaitForText text="Transcript" at={open} bold={true} />
      <Terminal.WaitForText text="━━━━━━━━━━" at={{row:open.row + 1,column:open.column}} />
      <Terminal.Screenshot name={"no-color-tabs-" + size.join("x")} />
    </XMD.Repl>
  </Test>
</Each>
