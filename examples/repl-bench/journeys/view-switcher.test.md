<Test name="The top bar holds the view switcher at 72×20 and navigation arrows at wider sizes" timeout="60s">
  <XMD.Repl columns={160} rows={36}>
    <Repl.Focus.Message />
    <Terminal.Type text="kept-message" />

    {/* Wider sizes show every view at once, so nothing is switched */}
    <Each in={[[160,36],[120,30]]} let="size">
      <Terminal.Resize columns={size[0]} rows={size[1]} />
      <Terminal.WaitForText text="kept-message" />
      <Terminal.WaitForText text="  XMD REPL    ←  →" at={{row:0,column:1}} endOfLine={true} />
      <Terminal.WaitForText text="Sidekick" row={2} />
      <Terminal.WaitForText text="Rounds" present={false} />
      <Terminal.Screenshot name={"top-bar-" + size.join("x")} />
    </Each>

    <Terminal.Resize columns={72} rows={20} />
    <Terminal.WaitForText text="Sidekick" bold={true} row={0} as="sidekick" />
    <Terminal.WaitForText text="XMD REPL" at={{row:0,column:3}} />
    <Terminal.WaitForText text="Sessions" row={0} as="sessions" />
    <Terminal.WaitForText text="Rounds" row={0} as="rounds" />
    <AssertEquals actual={sidekick.column + "Sidekick".length} expected={68} />
    <Terminal.WaitForText text="Sidekick" row={2} />
    <Terminal.WaitForText text="+ New Round" present={false} />
    <Terminal.WaitForText text="kept-message" />
    <Terminal.Screenshot name="top-bar-72x20-sidekick" />

    {/* By pointer. The labels stay in place as the selection moves */}
    <Terminal.Click at={rounds} />
    <Terminal.WaitForText text="Rounds" bold={true} at={{row:0,column:rounds.column}} />
    <Terminal.WaitForText text="Sidekick" row={0} bold={true} present={false} />
    <Terminal.WaitForText text="No Round yet" row={2} />
    <Terminal.WaitForText text="+ New Round" row={17} />
    <Terminal.Screenshot name="top-bar-72x20-rounds" />
    <Terminal.Click at={sessions} />
    <Terminal.WaitForText text="Sessions" bold={true} at={{row:0,column:sessions.column}} />
    <Terminal.WaitForText text="Transcript" row={2} />
    <Terminal.WaitForText text="+ New Round" present={false} />
    <Terminal.Screenshot name="top-bar-72x20-sessions" />
    <Terminal.Click at={sidekick} />
    <Terminal.WaitForText text="Sidekick" bold={true} at={sidekick} />
    <Terminal.WaitForText text="kept-message" />

    {/* By keyboard */}
    <Repl.Focus.SurfaceBar />
    <Terminal.WaitForText text="Sessions" row={0} focused={true} />
    <Terminal.Key key="ArrowRight" />
    <Terminal.WaitForText text="Rounds" row={0} focused={true} />
    <Terminal.Key key="Enter" />
    <Terminal.WaitForText text="Rounds" bold={true} row={0} focused={true} />
    <Terminal.WaitForText text="No Round yet" row={2} />
    <Terminal.Key key="ArrowRight" />
    <Terminal.WaitForText text="Sidekick" row={0} focused={true} />
    <Terminal.Key key="Enter" />
    <Terminal.WaitForText text="Sidekick" bold={true} at={sidekick} />
    <Terminal.Region name="sidekick-composer" focused={true}>
      <Terminal.WaitForText text="kept-message" />
    </Terminal.Region>
    <Terminal.Screenshot name="top-bar-72x20-keyboard" />

    {/* The Draft shortcut goes to Rounds, where the link opens the editor */}
    <Repl.Focus.Draft />
    <Terminal.WaitForText text="Rounds" bold={true} row={0} />
    <Terminal.WaitForText text="+ New Round" row={17} focused={true} />
    <Terminal.Key key="Enter" />
    <Terminal.WaitForText text="New round draft" focused={true} />
    <Terminal.Type text="<Output>Parcels counted</Output>" />
    <Terminal.WaitForText text="Submit" as="submit" />
    <Terminal.Click at={submit} />
    <Terminal.WaitForText text="Parcels counted" />
    <Terminal.WaitForText text="1 ✓" row={19} />
    <Terminal.Screenshot name="round-created-72x20" />

    {/* By pointer, and back without starting a Round */}
    <Terminal.WaitForText text="+ New Round" row={17} as="link" />
    <Terminal.Click at={link} />
    <Terminal.WaitForText text="New round draft" focused={true} />
    <Terminal.WaitForText text="Discard" as="discard" />
    <Terminal.Click at={discard} />
    <Terminal.WaitForText text="+ New Round" row={17} />
    <Terminal.Click at={sidekick} />
    <Terminal.WaitForText text="Sidekick" row={2} />
    <Terminal.WaitForText text="+ New Round" present={false} />

    {/* The title still opens the session details, over the row beneath it */}
    <Terminal.Click at={{row:0,column:3}} />
    <Terminal.WaitForText text="Exit REPL" focused={true} />
    <Terminal.WaitForText text="Sidekick" bold={true} row={0} />
    <Terminal.Key key="Escape" />
    <Terminal.WaitForText text="Exit REPL" present={false} />

    <Terminal.Resize columns={120} rows={30} />
    <Terminal.WaitForText text="  XMD REPL    ←  →" at={{row:0,column:1}} endOfLine={true} />
    <Terminal.WaitForText text="kept-message" />
  </XMD.Repl>
</Test>
