<Cwd as="checkout" />

<Test name="Answer Sidekick joins the other controls where Sidekick's row holds all of them" timeout="90s">
  <XMD.Repl columns={160} rows={36} sidekick-agent={checkout + "/examples/repl-bench/fixtures/gate-question.md"} waitTimeout="15s">
    <Repl.Focus.Message />
    <Terminal.Type text="Plan the gates." />
    <Terminal.Key key="Enter" />
    <Terminal.WaitForText text="Answer Sidekick" as="arrived" />
    <Terminal.Click at={arrived} />
    <Terminal.WaitForText text="○ east" focused={true} />
    <Terminal.Key key="Escape" />
    <Terminal.WaitForText text="Submit to Sidekick" present={false} />
    <Repl.Focus.Message />
    <Terminal.Type text="kept-message" />

    {/* Columns, rows, whether Sessions is folded, the rows the button stands above the controls, and Sidekick's width */}
    <Each in={[[120,30,false,1,56],[160,36,false,1,70],[161,36,false,0,71],[164,36,false,0,73],[240,45,false,0,99],[320,50,false,0,99],[120,30,true,1,68],[124,30,true,1,70],[125,30,true,0,71],[157,45,true,0,89],[160,36,true,0,91]]} let="size">
      <Let as="name" value={size[0] + "x" + size[1] + (size[2] ? "-folded" : "-open")} />
      <Terminal.Resize columns={size[0]} rows={size[1]} />
      <If condition={size[2] && size[0] === 120}>
        <Terminal.WaitForText text="‹" at={{row:2,column:23}} as="fold" />
        <Terminal.Click at={fold} />
        <Terminal.WaitForText text="Transcript" row={0} focused={true} />
        <Repl.Focus.Message />
      </If>
      <Terminal.WaitForText text="Transcript" row={size[2] ? 0 : 2} />
      <Terminal.WaitForText text="│" at={{row:2,column:size[0] - size[4]}} />
      <Terminal.WaitForText text="└" at={{row:size[1] - 3,column:size[0] - size[4] + 2}} />
      <Repl.Sidekick.ReadComposer as="box" />
      <Let as="controls" value={box.top - 2} />
      <AssertEquals actual={box.bottom} expected={size[1] - 3} />
      <Terminal.WaitForText text="Enqueue   Stop Sidekick" row={controls} endOfLine={true} />
      <Terminal.WaitForText text="Answer Sidekick" row={controls - size[3]} as="open" />
      <Terminal.WaitForText text="─────" row={controls - 1} />
      <Terminal.WaitForText text="↻" row={controls} as="loop" />
      <If condition={size[3] === 1}>
        <Terminal.WaitForText text="xmd-test-" at={{row:controls,column:open.column}} />
        <Else>
          <Terminal.WaitForText text={size[4] < 80 ? "↻   Answer Sidekick" : "↻ Loop   Answer Sidekick"} at={loop} />
        </Else>
      </If>
      <Terminal.WaitForText text="Gate log 45." as="last" />
      <Terminal.WaitForText text="kept-message" />
      <Terminal.Screenshot name={"question-" + name} />
      <Terminal.Click at={open} />
      <Terminal.WaitForText text="○ east" focused={true} />
      <Terminal.WaitForText text="? Sidekick asks" />
      <Terminal.WaitForText text="Answer Sidekick" present={false} />
      <Terminal.WaitForText text="Enqueue   Stop Sidekick" row={controls} endOfLine={true} />
      <Terminal.WaitForText text="Submit to Sidekick" as="send" />
      <Terminal.WaitForText text="Close" at={{row:send.row,column:send.column - 8}} as="close" />
      <Terminal.WaitForText text="Transcript" row={size[2] ? 0 : 2} />
      <Terminal.Screenshot name={"answering-" + name} />
      <Terminal.Click at={close} />
      <Terminal.WaitForText text="Answer Sidekick" at={open} focused={true} />
      <Terminal.WaitForText text="Gate log 45." at={last} />
      <Terminal.WaitForText text="↻" at={loop} />
      <Terminal.Screenshot name={"focused-" + name} />
      <Repl.Focus.Message />
    </Each>
  </XMD.Repl>
</Test>

<Test name="A Sidekick line holds 90 cells in a wide window, and no more in a wider one" timeout="90s">
  <XMD.Repl columns={240} rows={45} sidekick-agent={checkout + "/examples/repl-bench/fixtures/long-line.md"} waitTimeout="15s">
    <Repl.Focus.Message />
    <Terminal.Type text="Read the parcel code." />
    <Terminal.Key key="Enter" />
    <Each in={[[240,45],[320,50]]} let="size">
      <Terminal.Resize columns={size[0]} rows={size[1]} />
      <Terminal.WaitForText text="│" at={{row:2,column:size[0] - 99}} />
      <Terminal.WaitForText text={"[S] " + "0123456789".repeat(9)} at={{row:11,column:size[0]-95}} as="line" />
      <Terminal.WaitForText text={"0123456789".repeat(9)} at={{row:line.row + 1,column:line.column + 4}} endOfLine={true} />
      <Terminal.WaitForText text={"0123456789".repeat(2)} at={{row:line.row + 2,column:line.column + 4}} endOfLine={true} />
      <Terminal.Screenshot name={"longest-line-" + size.join("x")} />
    </Each>
  </XMD.Repl>
</Test>
