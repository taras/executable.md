<Each in={[[160,36],[120,30],[72,20]]} let="size">
  <Test name={"A choice is answered by its options and text by its line at " + size.join("x")} timeout="90s">
    <Let as="place" value={{row:size[1]-1,column:size[0]-8}} />
    <XMD.Repl columns={size[0]} rows={size[1]}>
      <Repl.Focus.Draft />
      <Terminal.Key key="Enter" />
      <Terminal.Type text={'<Elicit as="answer"><Form.Select1 name="decision" label="Decision" help="When the van leaves." required><Form.Item label="go" value="go" /><Form.Item label="wait" value="wait" /></Form.Select1><Form.Select1 name="gate" label="gate"><Form.Item label="east" value="east" /><Form.Item label="west" value="west" /></Form.Select1><Form.Input name="note" label="Note" required />Load the van?</Elicit>\n\n```js eval\nconst given = Object.keys(answer).sort().join(" and ");\nconst decision = answer.decision;\n```\n\n{given}: {decision}'} />
      <Terminal.WaitForText text="{given}: {decision}" />
      <Terminal.WaitForText text="Submit" as="submit" />
      <Terminal.Click at={submit} />
      <Terminal.WaitForText text="Answer" at={place} endOfLine={true} />
      <Terminal.Click at={place} />

      {/* Focus is on the first option, and nothing is chosen yet */}
      <Terminal.WaitForText text="○ go" focused={true} as="go" />
      <Terminal.WaitForText text="○ wait" as="wait" />
      <Terminal.WaitForText text="◉" present={false} />

      {/* The heading names who asks, with the way out at its end and a rule under it */}
      <Terminal.WaitForText text="Round 1 asks" as="heading" />
      <Terminal.WaitForText text="Close" row={heading.row} endOfLine={size[0] === 72} as="close" />
      <Terminal.WaitForText text="────────" at={{row:heading.row + 1,column:heading.column}} />
      <Terminal.WaitForText text="Submit to Round 1" endOfLine={size[0] === 72} as="buttons" />

      {/* A name, what it means, and its options share one left edge */}
      <Terminal.WaitForText text="Decision  Required" at={{row:go.row - 2,column:heading.column}} />
      <Terminal.WaitForText text="When the van leaves." at={{row:go.row - 1,column:heading.column}} />
      <AssertEquals actual={go.column} expected={heading.column} />
      <Terminal.WaitForText text="gate" at={{row:wait.row + 2,column:heading.column}} />
      <Terminal.WaitForText text="gate  Required" present={false} />
      <Terminal.WaitForText text="to fix" present={false} />
      <Terminal.WaitForText text="[submit]" present={false} />
      <Terminal.WaitForText text="[close]" present={false} />
      <Terminal.WaitForText text="go | wait" present={false} />
      <Terminal.Screenshot name={"form-open-" + size.join("x")} />

      {/* Letters answer nothing. Space chooses and does not send, and focus can leave the chosen option */}
      <Terminal.Type text="wait" />
      <Terminal.Type text=" " />
      <Terminal.WaitForText text="◉ go" at={go} focused={true} />
      <Terminal.WaitForText text="○ wait" at={wait} />
      <Terminal.Key key="ArrowDown" />
      <Terminal.WaitForText text="○ wait" at={wait} focused={true} />
      <Terminal.WaitForText text="◉ go" at={go} />
      <Terminal.Screenshot name={"form-chosen-and-focused-" + size.join("x")} />

      {/* A required choice moves and is never let go */}
      <Terminal.Click at={wait} />
      <Terminal.WaitForText text="◉ wait" at={wait} />
      <Terminal.WaitForText text="○ go" at={go} />
      <Terminal.Click at={wait} />
      <Terminal.Click at={go} />
      <Terminal.WaitForText text="◉ go" at={go} />
      <Terminal.Click at={go} />
      <Terminal.WaitForText text="◉ go" at={go} />

      {/* An optional one is let go by choosing it again, by pointer and by keyboard */}
      <Terminal.WaitForText text="○ west" as="west" />
      <Terminal.Click at={west} />
      <Terminal.WaitForText text="◉ west" at={west} />
      <Terminal.Click at={west} />
      <Terminal.WaitForText text="○ west" at={west} />
      <Terminal.Key key="ArrowUp" />
      <Terminal.WaitForText text="○ east" focused={true} />
      <Terminal.Key key="ArrowDown" />
      <Terminal.WaitForText text="○ west" at={west} focused={true} />
      <Terminal.Type text=" " />
      <Terminal.WaitForText text="◉ west" at={west} focused={true} />
      <Terminal.Type text=" " />
      <Terminal.WaitForText text="○ west" at={west} focused={true} />

      {/* What is still missing is said, what was chosen stays, and focus goes to the field to correct */}
      <Terminal.Key key="Tab" />
      <Terminal.WaitForText text="Submit to Round 1" at={buttons} focused={true} />
      <Terminal.Screenshot name={"form-submit-focused-" + size.join("x")} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="× 1 to fix" row={buttons.row} />
      <Terminal.WaitForText text="▎" focused={true} as="line" />
      <AssertEquals actual={line.column} expected={heading.column} />
      <Terminal.WaitForText text="Note  Required" at={{row:line.row - 1,column:line.column}} />
      <Terminal.WaitForText text="× Enter a value." at={{row:line.row + 1,column:line.column}} />
      <Terminal.Screenshot name={"form-invalid-" + size.join("x")} />

      {/* The options are still reachable from it, and the choice is as it was */}
      <Each in={["○ west","○ east","○ wait","◉ go"]} let="previous">
        <Terminal.Key key="Alt+ArrowUp" />
        <Terminal.WaitForText text={previous} focused={true} />
      </Each>
      <Each in={["○ wait","○ east","○ west","▎"]} let="next">
        <Terminal.Key key="Alt+ArrowDown" />
        <Terminal.WaitForText text={next} focused={true} />
      </Each>
      <Terminal.Screenshot name={"form-invalid-field-" + size.join("x")} />
      <Terminal.Type text="Bay six" />
      <Terminal.WaitForText text="▎ Bay six" focused={true} />
      <Terminal.Screenshot name={"form-text-" + size.join("x")} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="Submit to Round 1" at={buttons} focused={true} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="1 ✓" row={place.row} />
      <Terminal.WaitForText text="decision and note: go" />
      <Terminal.Screenshot name={"form-answered-" + size.join("x")} />
    </XMD.Repl>
  </Test>
</Each>

<Each in={[[160,36],[120,30],[72,20]]} let="size">
  <Test name={"Closing a Round question clears its password and keeps its choice at " + size.join("x")} timeout="90s">
    <Let as="place" value={{row:size[1]-1,column:size[0]-8}} />
    <XMD.Repl columns={size[0]} rows={size[1]}>
      <Repl.Focus.Draft />
      <Terminal.Key key="Enter" />
      <Terminal.Type text={'<Elicit as="answer"><Form.Secret name="code" label="code" required /><Form.Select1 name="gate" label="gate"><Form.Item label="east" value="east" /><Form.Item label="west" value="west" /></Form.Select1>Open the depot?</Elicit>\n\n```js eval\nconst given = Object.keys(answer).sort().join(" and ");\n```\n\nGiven: {given}.'} />
      <Terminal.WaitForText text="Given: {given}." />
      <Terminal.WaitForText text="Submit" as="submit" />
      <Terminal.Click at={submit} />
      <Terminal.WaitForText text="Answer" at={place} endOfLine={true} />
      <Terminal.Click at={place} />
      <Terminal.WaitForText text="▎" focused={true} />
      <Terminal.Type text="7319" />
      <Terminal.WaitForText text="▎ ••••" focused={true} />
      <Terminal.WaitForText text="7319" present={false} />
      <Terminal.WaitForText text="○ west" as="west" />
      <Terminal.Click at={west} />
      <Terminal.WaitForText text="◉ west" at={west} />
      <Terminal.Screenshot name={"form-protected-" + size.join("x")} />
      <Terminal.WaitForText text="Round 1 asks" as="heading" />
      <Terminal.WaitForText text="Close" row={heading.row} as="close" />
      <Terminal.Click at={close} />
      <Terminal.WaitForText text="Round 1 asks" present={false} />
      <Terminal.WaitForText text="Answer" at={place} endOfLine={true} />

      <Terminal.Click at={place} />
      <Terminal.WaitForText text="◉ west" />
      <Terminal.WaitForText text="•" present={false} />
      <Terminal.WaitForText text="▎" focused={true} />
      <Terminal.Type text="42" />
      <Terminal.WaitForText text="▎ ••" focused={true} />
      <Terminal.WaitForText text="Submit to Round 1" as="send" />
      <Terminal.Click at={send} />
      <Terminal.WaitForText text="1 ✓" row={place.row} />
      <Terminal.WaitForText text="Given: code and gate." />
    </XMD.Repl>
  </Test>
</Each>
