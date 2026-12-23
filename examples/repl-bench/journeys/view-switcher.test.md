<Test name="The top bar holds the view switcher at 72×20 and the title alone at wider sizes" timeout="60s">
  <XMD.Repl columns={160} rows={36}>
    <Repl.Focus.Message />
    <Terminal.Type text="kept-message" />

    {/* Wider sizes show every view at once, so nothing is switched */}
    <Each in={[[160,36],[120,30]]} let="size">
      <Terminal.Resize columns={size[0]} rows={size[1]} />
      <Terminal.WaitForText text="kept-message" />
      <Terminal.WaitForText text="  XMD REPL" at={{row:0,column:1}} endOfLine={true} />
      <Terminal.WaitForText text="SIDEKICK" row={1} />
      <Terminal.WaitForText text="Rounds" present={false} />
      <Terminal.Screenshot name={"top-bar-" + size.join("x")} />
    </Each>

    <Terminal.Resize columns={72} rows={20} />
    <Terminal.WaitForText text="* Sidekick" row={0} as="sidekick" />
    <Terminal.WaitForText text="XMD REPL" at={{row:0,column:3}} />
    <Terminal.WaitForText text="Sessions" row={0} as="sessions" />
    <Terminal.WaitForText text="Rounds" row={0} as="rounds" />
    <AssertEquals actual={sidekick.column + "* Sidekick".length} expected={70} />
    <Terminal.WaitForText text="SIDEKICK" row={1} />
    <Terminal.WaitForText text="+ New Round" present={false} />
    <Terminal.WaitForText text="kept-message" />
    <Terminal.Screenshot name="top-bar-72x20-sidekick" />

    {/* By pointer. The labels stay in place as the selection moves */}
    <Terminal.Click at={rounds} />
    <Terminal.WaitForText text="* Rounds" at={{row:0,column:rounds.column-2}} />
    <Terminal.WaitForText text="* Sidekick" present={false} />
    <Terminal.WaitForText text="› No Round yet" row={1} />
    <Terminal.WaitForText text="+ New Round" row={18} />
    <Terminal.Screenshot name="top-bar-72x20-rounds" />
    <Terminal.Click at={sessions} />
    <Terminal.WaitForText text="* Sessions" at={{row:0,column:sessions.column-2}} />
    <Terminal.WaitForText text="Transcript" row={1} />
    <Terminal.WaitForText text="+ New Round" present={false} />
    <Terminal.Screenshot name="top-bar-72x20-sessions" />
    <Terminal.Click at={{row:0,column:sidekick.column+2}} />
    <Terminal.WaitForText text="* Sidekick" at={sidekick} />
    <Terminal.WaitForText text="kept-message" />

    {/* By keyboard */}
    <Repl.Focus.SurfaceBar />
    <Terminal.WaitForText text="Sessions" row={0} focused={true} />
    <Terminal.Key key="ArrowRight" />
    <Terminal.WaitForText text="Rounds" row={0} focused={true} />
    <Terminal.Key key="Enter" />
    <Terminal.WaitForText text="* Rounds" row={0} focused={true} />
    <Terminal.WaitForText text="› No Round yet" row={1} />
    <Terminal.Key key="ArrowRight" />
    <Terminal.WaitForText text="Sidekick" row={0} focused={true} />
    <Terminal.Key key="Enter" />
    <Terminal.WaitForText text="* Sidekick" at={sidekick} />
    <Terminal.Region name="sidekick-composer" focused={true}>
      <Terminal.WaitForText text="kept-message" />
    </Terminal.Region>
    <Terminal.Screenshot name="top-bar-72x20-keyboard" />

    {/* The Draft shortcut goes to Rounds, where the link opens the editor */}
    <Repl.Focus.Draft />
    <Terminal.WaitForText text="* Rounds" row={0} />
    <Terminal.WaitForText text="+ New Round" row={18} focused={true} />
    <Terminal.Key key="Enter" />
    <Terminal.WaitForText text="New round draft" focused={true} />
    <Terminal.Type text="<Output>Parcels counted</Output>" />
    <Terminal.WaitForText text="Submit" as="submit" />
    <Terminal.Click at={submit} />
    <Terminal.WaitForText text="Parcels counted" />
    <Terminal.WaitForText text="1 ✓" row={19} />
    <Terminal.Screenshot name="round-created-72x20" />

    {/* By pointer, and back without starting a Round */}
    <Terminal.WaitForText text="+ New Round" row={18} as="link" />
    <Terminal.Click at={link} />
    <Terminal.WaitForText text="New round draft" focused={true} />
    <Terminal.WaitForText text="Discard" as="discard" />
    <Terminal.Click at={discard} />
    <Terminal.WaitForText text="+ New Round" row={18} />
    <Terminal.Click at={{row:0,column:sidekick.column+2}} />
    <Terminal.WaitForText text="SIDEKICK" row={1} />
    <Terminal.WaitForText text="+ New Round" present={false} />

    {/* The title still opens the session details, over the row beneath it */}
    <Terminal.Click at={{row:0,column:3}} />
    <Terminal.WaitForText text="Exit REPL" focused={true} />
    <Terminal.WaitForText text="* Sidekick" row={0} />
    <Terminal.Key key="Escape" />
    <Terminal.WaitForText text="Exit REPL" present={false} />

    <Terminal.Resize columns={120} rows={30} />
    <Terminal.WaitForText text="  XMD REPL" at={{row:0,column:1}} endOfLine={true} />
    <Terminal.WaitForText text="kept-message" />
  </XMD.Repl>
</Test>

<Test name="A waiting question keeps its own row outside Rounds at 72×20, and the row goes with it" timeout="60s">
  <XMD.Repl columns={72} rows={20}>
    <Repl.Focus.Draft />
    <Terminal.Key key="Enter" />
    <Terminal.Type text={'<Elicit schema={{type:"object",properties:{decision:{type:"string",enum:["go"]}},required:["decision"],additionalProperties:false}} as="answer">Load the van?</Elicit>\n\nDecision: {answer.decision}'} />
    <Terminal.WaitForText text="Submit" as="submit" />
    <Terminal.Click at={submit} />
    <Terminal.WaitForText text="[answer]" row={17} />
    <Terminal.WaitForText text="+ New Round" row={18} />

    <Terminal.WaitForText text="Sidekick" row={0} as="sidekick" />
    <Terminal.Click at={sidekick} />
    <Terminal.WaitForText text="[answer]" at={{row:1,column:4}} endOfLine={true} />
    <Terminal.WaitForText text="SIDEKICK" row={2} />
    <Terminal.WaitForText text="+ New Round" present={false} />
    <Terminal.Screenshot name="waiting-72x20-sidekick" />

    <Terminal.WaitForText text="Sessions" row={0} as="sessions" />
    <Terminal.Click at={sessions} />
    <Terminal.WaitForText text="[answer]" at={{row:1,column:4}} endOfLine={true} as="answer" />
    <Terminal.WaitForText text="Transcript" row={2} />
    <Terminal.WaitForText text="+ New Round" present={false} />
    <Terminal.Screenshot name="waiting-72x20-sessions" />

    {/* By pointer, then by keyboard, which answers it */}
    <Terminal.Click at={answer} />
    <Terminal.WaitForText text="Load the van?" />
    <Terminal.WaitForText text="[close]" as="close" />
    <Terminal.Click at={close} />
    <Terminal.WaitForText text="[close]" present={false} />
    <Terminal.Click at={sidekick} />
    <Terminal.WaitForText text="SIDEKICK" row={2} />
    <Repl.Focus.SurfaceBar />
    <Terminal.WaitForText text="Sessions" row={0} focused={true} />
    <Terminal.Key key="Tab" />
    <Terminal.WaitForText text="[answer]" row={1} focused={true} />
    <Terminal.Key key="Enter" />
    <Terminal.WaitForText text="Load the van?" />
    <Terminal.Screenshot name="waiting-72x20-form" />
    <Terminal.Type text="go" />
    <Terminal.WaitForText text="decision: go" />
    <Terminal.WaitForText text="[submit]" as="send" />
    <Terminal.Click at={send} />
    <Terminal.WaitForText text="1 ✓" row={19} />
    <Terminal.WaitForText text="[answer]" present={false} />
    <Terminal.WaitForText text="Sidekick" row={0} as="after" />
    <Terminal.Click at={after} />
    <Terminal.WaitForText text="SIDEKICK" row={1} />
    <Terminal.Screenshot name="answered-72x20" />
  </XMD.Repl>
</Test>
