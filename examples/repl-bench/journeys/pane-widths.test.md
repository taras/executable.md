<Test name="Sessions folds away and comes back, and every size divides its columns by the same rules" timeout="90s">
  <XMD.Repl columns={160} rows={36} waitTimeout="10s">
    <Repl.Focus.Draft />
    <Terminal.Key key="Enter" />
    <Terminal.WaitForText text="New round draft" focused={true} />
    <Terminal.Type text="kept-draft" />
    <Repl.Focus.Message />
    <Terminal.Type text="kept-message" />

    {/* Columns, rows, Sessions' width, and Sidekick's with Sessions open and folded */}
    <Each in={[[120,30,24,56,68],[157,45,35,69,89],[160,36,36,70,91],[240,45,46,99,99],[320,50,48,99,99]]} let="size">
      <Let as="name" value={size[0] + "x" + size[1]} />
      <Terminal.Resize columns={size[0]} rows={size[1]} />
      <Terminal.WaitForText text="│" at={{row:2,column:size[2]}} />
      <Terminal.WaitForText text="│" at={{row:2,column:size[0] - size[3]}} />
      <Terminal.WaitForText text="  XMD REPL    ←  →" at={{row:0,column:1}} endOfLine={true} />
      <Terminal.WaitForText text="Sessions" at={{row:2,column:size[0] === 120 ? 1 : 3}} />
      <Terminal.WaitForText text="‹" at={{row:2,column:size[0] === 120 ? 23 : size[2] - 3}} as="fold" />
      <Terminal.WaitForText text="kept-draft" />
      <Terminal.Region name="sidekick-composer" focused={true}>
        <Terminal.WaitForText text="kept-message" />
      </Terminal.Region>
      <Terminal.Screenshot name={"open-" + name} />

      {/* By pointer. The column leaves nothing behind, and focus goes to the one button that brings its tab back */}
      <Terminal.Click at={fold} />
      <Terminal.WaitForText text="Transcript" at={{row:0,column:23}} focused={true} />
      <Terminal.WaitForText text="Sessions" row={0} present={false} />
      <Terminal.WaitForText text="New round draft" at={{row:2,column:3}} />
      <Terminal.WaitForText text="│" at={{row:2,column:size[0] - size[4]}} />
      <Terminal.WaitForText text="Show token usage" present={false} />
      <Terminal.WaitForText text="‹" row={2} present={false} />
      <Terminal.WaitForText text="kept-draft" />
      <Terminal.WaitForText text="kept-message" />
      <Terminal.Screenshot name={"folded-" + name} />

      {/* By pointer it opens on the same tab, and by keyboard from the other tab its button names that tab */}
      <Terminal.Click at={{row:0,column:23}} />
      <Terminal.WaitForText text="Transcript" row={2} bold={true} focused={true} />
      <Terminal.WaitForText text="Transcript" row={0} present={false} />
      <Terminal.WaitForText text="│" at={{row:2,column:size[2]}} />
      <Terminal.Key key="ArrowLeft" />
      <Terminal.WaitForText text="Sessions" row={2} focused={true} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="Sessions" row={2} bold={true} />
      <Terminal.Key key="ArrowRight" />
      <Terminal.WaitForText text="Transcript" row={2} focused={true} />
      <Terminal.Key key="ArrowRight" />
      <Terminal.WaitForText text="‹" at={fold} focused={true} />
      <Terminal.Screenshot name={"fold-focused-" + name} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="Sessions" at={{row:0,column:23}} focused={true} />
      <Terminal.WaitForText text="Transcript" row={0} present={false} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="Sessions" row={2} bold={true} />
      <Terminal.WaitForText text="Transcript" row={2} as="transcript" />
      <Terminal.Click at={transcript} />
      <Terminal.WaitForText text="Transcript" row={2} bold={true} />
      <Repl.Focus.Message />
    </Each>

    {/* Resizing neither folds nor opens it, and the smallest size is drawn as before */}
    <Terminal.WaitForText text="‹" row={2} as="fold" />
    <Terminal.Click at={fold} />
    <Terminal.WaitForText text="Transcript" row={0} focused={true} />
    <Repl.Focus.Message />
    <Terminal.Resize columns={72} rows={20} />
    <Terminal.WaitForText text="Sidekick" bold={true} row={0} />
    <Terminal.WaitForText text="Rounds" row={0} />
    <Terminal.Region name="sidekick-composer" focused={true}>
      <Terminal.WaitForText text="kept-message" />
    </Terminal.Region>
    <Terminal.WaitForText text="Sessions" row={0} as="sessions" />
    <Terminal.Click at={sessions} />
    <Terminal.WaitForText text="Transcript" row={2} />
    <Terminal.WaitForText text="‹" row={2} present={false} />
    <Terminal.Screenshot name="narrow-72x20" />
    <Terminal.Resize columns={157} rows={45} />
    <Terminal.WaitForText text="Transcript" at={{row:0,column:23}} />
    <Terminal.WaitForText text="│" at={{row:2,column:68}} />
    <Terminal.WaitForText text="kept-draft" />
    <Terminal.WaitForText text="kept-message" />
    <Terminal.Screenshot name="folded-after-narrow-157x45" />
  </XMD.Repl>
</Test>
