<Each in={[[160,36],[120,30],[72,20]]} let="size">
  <Test name={"A choice is answered by its options and text by its line at " + size.join("x")} timeout="90s">
    <Let as="place" value={{row:size[1]-1,column:size[0]-8}} />
    <XMD.Repl columns={size[0]} rows={size[1]}>
      <Repl.Focus.Draft />
      <Terminal.Key key="Enter" />
      <Terminal.Type text={'<Elicit schema={{type:"object",properties:{decision:{type:"string",enum:["go","wait"]},gate:{type:"string",enum:["east","west"]},note:{type:"string"}},required:["decision","note"],additionalProperties:false}} as="answer">Load the van?</Elicit>\n\n```js eval\nconst given = Object.keys(answer).sort().join(" and ");\nconst decision = answer.decision;\n```\n\n{given}: {decision}'} />
      <Terminal.WaitForText text="Submit" as="submit" />
      <Terminal.Click at={submit} />
      <Terminal.WaitForText text="Answer" at={place} endOfLine={true} />
      <Terminal.Click at={place} />

      {/* Focus is on the first option, and nothing is chosen yet */}
      <Terminal.WaitForText text="○ go" focused={true} as="go" />
      <Terminal.WaitForText text="○ wait" as="wait" />
      <Terminal.WaitForText text="◉" present={false} />
      <Terminal.WaitForText text="*decision:" as="named" />
      <Terminal.WaitForText text="Close   Submit" endOfLine={size[0] === 72} as="buttons" />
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
      <Terminal.WaitForText text="Submit" row={buttons.row} focused={true} />
      <Terminal.Screenshot name={"form-submit-focused-" + size.join("x")} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="must have required property" />
      <Terminal.WaitForText text="◉ go" />
      <Terminal.Screenshot name={"form-invalid-" + size.join("x")} />

      {/* Going back in lands on the chosen option. Text goes into its own line, and Enter there sends the form */}
      <Terminal.Key key="Shift+Tab" />
      <Terminal.WaitForText text="◉ go" focused={true} />
      <Each in={["○ wait","○ east","○ west","*note:","="]} let="next">
        <Terminal.Key key="Alt+ArrowDown" />
        <Terminal.WaitForText text={next} focused={true} />
      </Each>
      <Terminal.Type text="Bay six" />
      <Terminal.WaitForText text="= Bay six" focused={true} />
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
      <Terminal.WaitForText text="=" focused={true} />
      <Terminal.Type text="7319" />
      <Terminal.WaitForText text="= ********" focused={true} />
      <Terminal.WaitForText text="7319" present={false} />
      <Terminal.WaitForText text="○ west" as="west" />
      <Terminal.Click at={west} />
      <Terminal.WaitForText text="◉ west" at={west} />
      <Terminal.Screenshot name={"form-protected-" + size.join("x")} />
      <Terminal.WaitForText text="Close   Submit" as="close" />
      <Terminal.Click at={close} />
      <Terminal.WaitForText text="Close   Submit" present={false} />
      <Terminal.WaitForText text="Answer" at={place} endOfLine={true} />

      <Terminal.Click at={place} />
      <Terminal.WaitForText text="○ west" at={west} />
      <Terminal.WaitForText text="◉" present={false} />
      <Terminal.WaitForText text="********" present={false} />
      <Terminal.Type text="42" />
      <Terminal.WaitForText text="= ********" focused={true} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="1 ✓" row={place.row} />
      <Terminal.WaitForText text="Given: code." />
    </XMD.Repl>
  </Test>
</Each>
