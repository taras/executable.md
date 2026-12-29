<Each in={[[160,36],[120,30],[72,20]]} let="size">
  <Test name={"Answer opens the waiting Round's question in place of the draft and gives the draft back at " + size.join("x")} timeout="90s">
    <Let as="place" value={{row:size[1]-1,column:size[0]-8}} />
    <Let as="numbers" value={size[1] - 1} />
    <XMD.Repl columns={size[0]} rows={size[1]}>
      <Repl.Focus.Draft />
      <Terminal.Key key="Enter" />
      <Terminal.Type text={'<Elicit as="answer"><Form.Select1 name="decision" label="Loading decision" help="Say go when the van is ready to be loaded at bay six." required><Form.Item label="go" value="go" /><Form.Item label="wait" value="wait" /></Form.Select1>Load the van?</Elicit>\n\nDecision: {answer.decision}'} />
      <Terminal.WaitForText text="Decision: {answer.decision}" />
      <Terminal.WaitForText text="Submit" as="submit" />
      <Terminal.Click at={submit} />

      {/* Waiting: the question stays closed until somebody asks for it */}
      <Terminal.WaitForText text="Answer" at={place} endOfLine={true} />
      <Terminal.WaitForText text="1 ?" row={numbers} as="number" />
      <Terminal.WaitForText text="Submit to " present={false} />
      <Terminal.WaitForText text="[answer]" present={false} />

      {/* A draft longer than its box, with the caret in its middle and the box wheeled to its start */}
      <Repl.Focus.Draft />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="New round draft" focused={true} />
      <Terminal.Type text={Array.from({length:40},(_,at)=>"parcel "+(at+1)).join("\n")} />
      <Terminal.WaitForText text="│ parcel 40" as="last" />
      <Terminal.Key key="ArrowUp" />
      <Terminal.Key key="ArrowUp" />
      <Terminal.Scroll at={{row:5,column:last.column+4}} delta={-60} />
      <Terminal.WaitForText text="│ parcel 1 " as="first" />
      <Terminal.WaitForText text="parcel 40" present={false} />
      <Terminal.WaitForText text="Answer" at={place} endOfLine={true} />
      <Terminal.WaitForText text="1 ?" at={number} />
      <Terminal.WaitForText text="Submit to " present={false} />
      <Terminal.Screenshot name={"answer-waiting-draft-" + size.join("x")} />

      {/* By pointer, an answer it refuses, then Close */}
      <Terminal.Click at={place} />
      <Terminal.WaitForText text="Load the van?" />
      <Terminal.WaitForText text="at bay" />
      <Terminal.WaitForText text="six." />
      <Terminal.WaitForText text="New round draft" present={false} />
      <Terminal.WaitForText text="Discard" present={false} />
      <Terminal.WaitForText text="Answer" row={numbers} present={false} />
      <Terminal.WaitForText text="1 ?" at={number} />
      <Terminal.Screenshot name={"question-open-" + size.join("x")} />
      <Terminal.WaitForText text="○ go" focused={true} />
      <Terminal.WaitForText text="Submit" as="send" />
      <Terminal.Click at={send} />
      <Terminal.WaitForText text="Choose one of: go, wait." />
      <Terminal.WaitForText text="Load the van?" />
      <Terminal.WaitForText text="◉" present={false} />
      <Terminal.WaitForText text="Answer" row={numbers} present={false} />
      <Terminal.Screenshot name={"question-invalid-" + size.join("x")} />
      <Terminal.WaitForText text="Round 1 asks" as="heading" />
      <Terminal.WaitForText text="Close" row={heading.row} as="close" />
      <Terminal.Click at={close} />
      <Terminal.WaitForText text="Submit to " present={false} />
      <Terminal.WaitForText text="│ parcel 1 " at={first} />
      <Terminal.WaitForText text="New round draft" focused={true} />
      <Terminal.WaitForText text="Answer" at={place} endOfLine={true} />
      <Terminal.Screenshot name={"draft-after-close-" + size.join("x")} />

      {/* By keyboard: the timeline, then Answer, then Escape */}
      <Repl.Focus.History />
      <Terminal.WaitForText text="1 ?" at={number} focused={true} />
      <Terminal.Key key="Tab" />
      <Terminal.WaitForText text="Answer" at={place} focused={true} />
      <Terminal.WaitForText text="│ parcel 1 " at={first} />
      <Terminal.Screenshot name={"answer-focused-" + size.join("x")} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="Load the van?" />
      <Terminal.Key key="Escape" />
      <Terminal.WaitForText text="Load the van?" present={false} />
      <Terminal.WaitForText text="│ parcel 1 " at={first} />
      <Terminal.WaitForText text="New round draft" focused={true} />

      {/* An answer it takes settles the Round and leaves the draft as it was */}
      <Terminal.Click at={place} />
      <Terminal.WaitForText text="Load the van?" />
      <Terminal.Type text=" " />
      <Terminal.WaitForText text="◉ go" focused={true} />
      <Terminal.Key key="Tab" />
      <Terminal.WaitForText text="Submit" focused={true} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="1 ✓" at={number} />
      <Terminal.WaitForText text="Answer" present={false} />
      <Terminal.WaitForText text="│ parcel 1 " at={first} />
      <Terminal.WaitForText text="New round draft" focused={true} />
      <Terminal.Screenshot name={"draft-after-answer-" + size.join("x")} />

      {/* The caret is where it was: two lines up, after "parcel 38" */}
      <Terminal.Type text="?" />
      <Terminal.WaitForText text="│ parcel 38?" />
      <Terminal.Screenshot name={"draft-caret-" + size.join("x")} />
      <Terminal.WaitForText text="2 " row={numbers} present={false} />
    </XMD.Repl>
  </Test>
</Each>

<Test name="Answer is in the same place in every view at 72×20, and beside every pane at wider sizes" timeout="90s">
  <XMD.Repl columns={72} rows={20}>
    <Let as="place" value={{row:19,column:64}} />
    <Repl.Focus.Draft />
    <Terminal.Key key="Enter" />
    <Terminal.Type text={'<Elicit as="answer"><Form.Select1 name="decision" label="decision" required><Form.Item label="go" value="go" /></Form.Select1>Load the van?</Elicit>\n\nDecision: {answer.decision}'} />
    <Terminal.WaitForText text="Decision: {answer.decision}" />
    <Terminal.WaitForText text="Submit" as="submit" />
    <Terminal.Click at={submit} />
    <Terminal.WaitForText text="Answer" at={place} endOfLine={true} />
    <Terminal.WaitForText text="Submit to " present={false} />
    <Terminal.Screenshot name="answer-72x20-rounds" />

    {/* Nothing is added above either of the other views */}
    <Terminal.WaitForText text="Sidekick" row={0} as="sidekick" />
    <Terminal.Click at={sidekick} />
    <Terminal.WaitForText text="Sidekick" row={2} />
    <Terminal.WaitForText text="Answer" at={place} endOfLine={true} />
    <Terminal.Screenshot name="answer-72x20-sidekick" />
    <Terminal.WaitForText text="Sessions" row={0} as="sessions" />
    <Terminal.Click at={sessions} />
    <Terminal.WaitForText text="Transcript" row={2} />
    <Terminal.WaitForText text="Answer" at={place} endOfLine={true} />
    <Terminal.Screenshot name="answer-72x20-sessions" />

    {/* By pointer from Sessions, and by keyboard from Sidekick */}
    <Terminal.Click at={place} />
    <Terminal.WaitForText text="Submit to " />
    <Terminal.WaitForText text="Round 1 asks" as="heading" />
    <Terminal.WaitForText text="Close" row={heading.row} as="close" />
    <Terminal.Click at={close} />
    <Terminal.WaitForText text="Submit to " present={false} />
    <Terminal.WaitForText text="Answer" at={place} focused={true} />
    <Terminal.Click at={sidekick} />
    <Terminal.WaitForText text="Sidekick" row={2} />
    <Repl.Focus.History />
    <Terminal.WaitForText text="1 " row={19} focused={true} />
    <Terminal.Key key="Tab" />
    <Terminal.WaitForText text="Answer" at={place} focused={true} />
    <Terminal.Key key="Enter" />
    <Terminal.WaitForText text="Submit to " />
    <Terminal.Key key="Escape" />
    <Terminal.WaitForText text="Submit to " present={false} />
    <Terminal.WaitForText text="Answer" at={place} focused={true} />

    {/* Every pane at once: the question takes the Round pane and leaves the others */}
    <Each in={[[120,30],[160,36]]} let="size">
      <Terminal.Resize columns={size[0]} rows={size[1]} />
      <Terminal.WaitForText text="Answer" at={{row:size[1]-1,column:size[0]-8}} endOfLine={true} as="wide" />
      <Terminal.WaitForText text="Stop" row={size[1] - 3} as="stop" />
      <Terminal.Screenshot name={"answer-waiting-" + size.join("x")} />
      <Terminal.Click at={wide} />
      <Terminal.WaitForText text="Submit to " />
      <Terminal.WaitForText text="Sidekick" row={2} />
      <Terminal.WaitForText text="Transcript" row={2} />
      <Terminal.WaitForText text="? Round 1" row={size[1] - (size[0] === 72 ? 4 : 5)} />
      <Terminal.WaitForText text="Stop" at={stop} />
      <Terminal.Screenshot name={"question-beside-" + size.join("x")} />
      <Terminal.Key key="Escape" />
      <Terminal.WaitForText text="Submit to " present={false} />
      <Terminal.WaitForText text="Answer" at={wide} focused={true} />
    </Each>

    <Terminal.Key key="Enter" />
    <Terminal.WaitForText text="Submit to " />
    <Terminal.WaitForText text="○ go" as="go" />
    <Terminal.Click at={go} />
    <Terminal.WaitForText text="◉ go" at={go} />
    <Terminal.WaitForText text="Submit" as="send" />
    <Terminal.Click at={send} />
    <Terminal.WaitForText text="1 ✓" row={35} />
    <Terminal.WaitForText text="Answer" row={35} present={false} />
    <Terminal.Screenshot name="answered-160x36" />
  </XMD.Repl>
</Test>
