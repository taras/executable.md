<Each in={[[160,36],[120,30],[72,20]]} let="size">
  <Test name={"A choice is answered by its options and text by its line at " + size.join("x")} timeout="90s">
    <Let as="place" value={{row:size[1]-1,column:size[0]-8}} />
    <XMD.Repl columns={size[0]} rows={size[1]}>
      <Repl.Focus.Draft />
      <Terminal.Key key="Enter" />
      <Terminal.Type text={'<Elicit schema={{type:"object",properties:{decision:{type:"string",title:"Decision",description:"When the van leaves.",enum:["go","wait"]},gate:{type:"string",enum:["east","west"]},note:{type:"string",title:"Note"}},required:["decision","note"],additionalProperties:false}} as="answer">Load the van?</Elicit>\n\n```js eval\nconst given = Object.keys(answer).sort().join(" and ");\nconst decision = answer.decision;\n```\n\n{given}: {decision}'} />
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

      {/* Letters answer nothing. Enter chooses and does not send, and focus can leave the chosen option */}
      <Terminal.Type text="wait" />
      <Terminal.Key key="Enter" />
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
      <Terminal.Key key="ArrowDown" />
      <Terminal.Key key="ArrowDown" />
      <Terminal.WaitForText text="○ west" at={west} focused={true} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="◉ west" at={west} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="○ west" at={west} />

      {/* What is still missing is said, and what was chosen stays */}
      <Terminal.Key key="Tab" />
      <Terminal.WaitForText text="Submit to Round 1" at={buttons} focused={true} />
      <Terminal.Screenshot name={"form-submit-focused-" + size.join("x")} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="× 1 to fix" row={buttons.row} />
      <Terminal.WaitForText text="◉ go" />
      <Terminal.Screenshot name={"form-invalid-" + size.join("x")} />

      {/* Going back in lands on the chosen option. Text goes into its own line, and Enter there sends the form */}
      <Terminal.Key key="Shift+Tab" />
      <Terminal.WaitForText text="◉ go" focused={true} />
      <Each in={["○ wait","○ east","○ west","Note  Required","▎"]} let="next">
        <Terminal.Key key="Alt+ArrowDown" />
        <Terminal.WaitForText text={next} focused={true} />
      </Each>
      <Terminal.WaitForText text="▎" focused={true} as="line" />
      <AssertEquals actual={line.column} expected={heading.column} />
      <Terminal.WaitForText text="× must have required property" at={{row:line.row + 1,column:line.column}} />
      <Terminal.Screenshot name={"form-invalid-field-" + size.join("x")} />
      <Terminal.Type text="Bay six" />
      <Terminal.WaitForText text="▎ Bay six" focused={true} />
      <Terminal.Screenshot name={"form-text-" + size.join("x")} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="1 ✓" row={place.row} />
      <Terminal.WaitForText text="decision and note: go" />
      <Terminal.Screenshot name={"form-answered-" + size.join("x")} />
    </XMD.Repl>
  </Test>
</Each>

<Each in={[[160,36],[120,30],[72,20]]} let="size">
  <Test name={"A protected field stays hidden, and closing a Round's question alone discards its input, at " + size.join("x")} timeout="90s">
    <Let as="place" value={{row:size[1]-1,column:size[0]-8}} />
    <XMD.Repl columns={size[0]} rows={size[1]}>
      <Repl.Focus.Draft />
      <Terminal.Key key="Enter" />
      <Terminal.Type text={'<Elicit schema={{type:"object",properties:{code:{type:"string",writeOnly:true},gate:{type:"string",enum:["east","west"]}},required:["code"],additionalProperties:false}} as="answer">Open the depot?</Elicit>\n\n```js eval\nconst given = Object.keys(answer).sort().join(" and ");\n```\n\nGiven: {given}.'} />
      <Terminal.WaitForText text="Submit" as="submit" />
      <Terminal.Click at={submit} />
      <Terminal.WaitForText text="Answer" at={place} endOfLine={true} />
      <Terminal.Click at={place} />
      <Terminal.WaitForText text="▎" focused={true} />
      <Terminal.Type text="7319" />
      <Terminal.WaitForText text="▎ ********" focused={true} />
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
      <Terminal.WaitForText text="○ west" at={west} />
      <Terminal.WaitForText text="◉" present={false} />
      <Terminal.WaitForText text="********" present={false} />
      <Terminal.Type text="42" />
      <Terminal.WaitForText text="▎ ********" focused={true} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="1 ✓" row={place.row} />
      <Terminal.WaitForText text="Given: code." />
    </XMD.Repl>
  </Test>
</Each>
