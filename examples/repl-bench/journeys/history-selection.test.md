<Test name="Live ranges and recorded work across three layouts" timeout="1200s">
  <Cwd as="checkout" />
  <XMD.Build checkout={checkout}>
    <TempDir>

      ```sh exec
      git init -q
      seq 31 > cart.md
      ```

      <Terminal columns={160} rows={36}>
        <XMD.Repl expectExit={true} as="closed">
          <Each in={Array.from({length:155}, (_,i) => i+1)} let="n">
            <Let as="doc" value={n === 145 ? '<File path="cart.md" as="cart" />\n<Output>Enclosing cart receipt.</Output>' : n === 155 ? '<Output>Requested changes:</Output>\n'+Array.from({length:45}, (_,i) => 'Review case '+(i+1)).join('\n') : '<Output>'+(n === 143 ? 'M cart.md' : 'Retained '+n)+'</Output>'} />
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.Type text={doc} />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text="> Send" />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text={"Ready for Entry "+(n+1)} />
          </Each>
          <Each in={[{cols:160, rows:36},{cols:120,rows:30},{cols:72,rows:20}]} let="size">
            <Terminal.Resize columns={size.cols} rows={size.rows} />
            <Repl.Focus.History />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="146–155" row={size.rows-1} as="latestRange" />
            <Terminal.Click at={latestRange} />
            <Terminal.WaitForText text="> 155" row={size.rows-1} as="latestChip" />
            <Terminal.Click at={latestChip} />
            <Terminal.WaitForText text="155/155" />
            <Terminal.WaitForText text="Source" as="sourceTab" />
            <Terminal.Click at={sourceTab} />
            <Terminal.WaitForText text="Review case" />
            <Terminal.Scroll at={{row:sourceTab.row+6,column:sourceTab.column+4}} delta={-6} />
            <Let as="sixthLine" value={size.cols === 120 ? "│  6 " : "case 6"} />
            <Terminal.WaitForText text={sixthLine} as="six" />
            <Terminal.Scroll at={six} delta={1} />
            <Terminal.WaitForText text={sixthLine} row={six.row} present={false} />
            <Repl.Focus.History />
            <Terminal.WaitForText text="> [History] ▾" row={size.rows-1} as="launcher" />
            <Terminal.WaitForText text={sixthLine} as="anchor" />
            <If condition={size.cols === 160}>
              <Terminal.Click at={launcher} />
              <Else><Terminal.Key key="Enter" /></Else>
            </If>
            <Terminal.WaitForText text="136–145" row={size.rows-1} as="range" />
            <Terminal.WaitForText text={sixthLine} row={anchor.row} />
            <Terminal.Screenshot name={"ranges-"+size.cols} />
            <Terminal.Click at={range} />
            <Terminal.WaitForText text="> 145" row={size.rows-1} as="chip" />
            <Terminal.Screenshot name={"range-"+size.cols} />
            <Terminal.Key key="ArrowLeft" />
            <Terminal.WaitForText text="> 144" row={size.rows-1} />
            <Terminal.Key key="ArrowRight" />
            <Terminal.WaitForText text="> 145" row={size.rows-1} />
            <Terminal.WaitForText text={sixthLine} row={anchor.row} />
            <If condition={size.cols === 120}>
              <Terminal.Click at={chip} />
              <Else><Terminal.Key key="Enter" /></Else>
            </If>
            <Terminal.WaitForText text="Round 145 · ✓ completed" />
            <Terminal.WaitForText text="Enclosing" />
            <Terminal.WaitForText text="145/155" />
            <Terminal.WaitForText text="File" row={size.rows-1} as="file" />
            <Terminal.WaitForText text="> source" row={size.rows-1} />
            <Terminal.Screenshot name={"output-"+size.cols} />
            <Terminal.Key key="ArrowRight" />
            <Terminal.WaitForText text="> File" row={size.rows-1} />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="Step 2 ·" />
            <Terminal.WaitForText text="cart.md" />
            <Terminal.Screenshot name={"file-"+size.cols} />
            <Terminal.WaitForText text="ROUND 145" row={size.rows-1} as="back" />
            <Terminal.Click at={back} />
            <Terminal.WaitForText text="> 145" row={size.rows-1} />
            <Terminal.WaitForText text="Step 2 ·" />
            <Terminal.WaitForText text="143" row={size.rows-1} as="empty" />
            <Terminal.Click at={empty} />
            <Terminal.WaitForText text="No recorded steps" row={size.rows-1} />
            <Terminal.WaitForText text="M cart.md" />
            <Terminal.Screenshot name={"empty-"+size.cols} />
          </Each>
          <Terminal.WaitForText text="ROUND 143" row={19} as="back" />
          <Terminal.Click at={back} />
          <Terminal.WaitForText text="> 143" row={19} />
          <Terminal.WaitForText text="145" row={19} as="cart" />
          <Terminal.Click at={cart} />
          <Terminal.WaitForText text="> source" row={19} />
          <Terminal.Key key="ArrowRight" />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Step 2 · File" />
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>
        <AssertStringIncludes actual={closed.location} expected="/entries/entry-145?step=" />
        <XMD.Repl resume={closed.resume} expectExit={true} as="latest">
          <Terminal.WaitForText text="Step 2 · File" />
          <Terminal.WaitForText text="31 lines" />
          <Repl.Focus.History />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="146–155" as="range" />
          <Terminal.Click at={range} />
          <Terminal.WaitForText text="> 155" as="tip" />
          <Terminal.Click at={tip} />
          <Terminal.WaitForText text="155/155" />
          <Terminal.WaitForText text="Requested" />
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>
        <AssertStringIncludes actual={latest.location} expected="/entries/entry-155?tab=output" />
      </Terminal>
    </TempDir>
  </XMD.Build>
</Test>

<Test name="A later completion preserves the live Round reading" timeout="1200s">
  <Cwd as="checkout" />
  <XMD.Build checkout={checkout}>
    <TempDir>

      ```sh exec
      git init -q
      seq 31 > cart.md
      ```

      <Terminal columns={160} rows={36}>
        <XMD.Repl expectExit={true} as="closed">
          <Each in={Array.from({length:9}, (_,i) => i+1)} let="n">
            <Let as="doc" value={n === 9 ? '```sh exec\necho Holding; while [ ! -f round-release ]; do sleep 0.05; done; echo "Saved cart edit"\n```' : n === 7 ? '<Output>Requested changes:</Output>\n'+Array.from({length:45}, (_,i) => 'Review case '+(i+1)).join('\n') : '<Output>Retained '+n+'</Output>'} />
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.Type text={doc} />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text="> Send" />
            <Terminal.Key key="Enter" />
            <If condition={n !== 9}><Terminal.WaitForText text={"Ready for Entry "+(n+1)} /></If>
          </Each>
          <Terminal.WaitForText text="Entry 9 running" row={0} />
          <Terminal.WaitForText text="9 ⠋" row={35} />
          <Terminal.WaitForText text="7 ✓" row={35} as="seven" />
          <Terminal.Click at={seven} />
          <Terminal.WaitForText text="Round 7 · ✓ completed" />
          <Terminal.WaitForText text="Source" row={2} as="source" />
          <Terminal.Click at={source} />
          <Terminal.WaitForText text="Review case 6" as="six" />
          <Terminal.Scroll at={six} delta={1} />
          <Terminal.WaitForText text="Review case 1 " present={false} />
          <Terminal.WaitForText text="Review case 6" as="anchor" />
          <Terminal.WaitForText text="ROUND 7" row={35} as="back" />
          <Terminal.Click at={back} />
          <Terminal.WaitForText text="> 7" row={35} />
          <File path="round-release">release</File>
          <Terminal.WaitForText text="9 ✓" row={35} as="nine" />
          <Terminal.WaitForText text="> 7" row={35} />
          <Terminal.WaitForText text="Review case 6" row={anchor.row} />
          <Terminal.WaitForText text="Round 7 · ✓ completed" />
          <Terminal.WaitForText text="7/9" />
          <Terminal.Screenshot name="round-seven-after-completion" />
          <Terminal.Click at={nine} />
          <Terminal.WaitForText text="Round 9 · ✓ completed" />
          <Terminal.WaitForText text="Saved cart edit" />
          <Terminal.WaitForText text="9/9" />
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>
        <AssertStringIncludes actual={closed.location} expected="/entries/entry-9?tab=output" />
      </Terminal>
    </TempDir>
  </XMD.Build>
</Test>

<Test name="The Rounds picker reveals older retained programs" timeout="1200s">
  <Cwd as="checkout" />
  <XMD.Build checkout={checkout}>
    <TempDir>

      ```sh exec
      git init -q
      ```

      <Terminal columns={160} rows={36}>
        <XMD.Repl expectExit={true} as="closed">
          <Each in={Array.from({length:357}, (_,i) => i+1)} let="n">
            <Let as="doc" value={n === 357 ? '```sh exec\nwhile [ ! -f release-last ]; do sleep 0.05; done\n```\n<Output>Retained 357</Output>' : n === 6 ? '```sh exec\nsleep 120\n```' : '<Output>' + (n === 355 ? 'The invoice totals match the saved checkout.' : n === 356 ? 'Three handoffs are staged for publication.' : 'Retained '+n)+'</Output>'} />
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.Type text={doc} />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text="> Send" />
            <Terminal.Key key="Enter" />
            <If condition={n === 357}>
              <Terminal.WaitForText text="357 ⠋" row={35} />
              <Terminal.Resize columns={72} rows={20} />
              <Terminal.WaitForText text="357 ⠋" row={19} />
              <Terminal.WaitForText text="HEAD · LIVE" row={19} />
              <Terminal.Screenshot name="running-newest-narrow" />
              <File path="release-last">release</File>
              <Terminal.WaitForText text="357 ✓" row={19} />
              <Terminal.Resize columns={160} rows={36} />
            </If>
            <If condition={n === 6}>
              <Terminal.WaitForText text="6 ⠋" row={35} />
              <Terminal.WaitForText text="Stop" as="stop" />
              <Terminal.Click at={stop} />
              <Terminal.WaitForText text="6 -" row={35} />
            </If>
            <Terminal.WaitForText text={"Ready for Entry "+(n+1)} />
          </Each>
          <Terminal.WaitForText text="357 ✓" row={35} as="tip" />
          <Terminal.Click at={tip} />
          <Terminal.WaitForText text="ROUND 357" row={35} />
          <Terminal.WaitForText text="Rounds" row={1} as="rounds" />
          <Terminal.Click at={rounds} />
          <Terminal.WaitForText text="> 357  ✓" />
          <Terminal.Key key="End" />
          <Terminal.WaitForText text=">   1  ✓" />
          <Terminal.WaitForText text="  6  -" />
          <Terminal.Screenshot name="oldest-visible" />
          <Terminal.Key key="Home" />
          <Terminal.WaitForText text="> 357  ✓" />
          <Terminal.Key key="ArrowDown" />
          <Terminal.WaitForText text="> 356  ✓" />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Three handoffs" />
          <Terminal.WaitForText text="ROUND 357" row={35} present={false} />
          <Terminal.Click at={rounds} />
          <Terminal.WaitForText text="> 356  ✓" />
          <Terminal.Key key="ArrowDown" />
          <Terminal.WaitForText text="> 355  ✓" />
          <Terminal.Key key="Escape" />
          <Terminal.WaitForText text="Three handoffs" />
          <Terminal.Click at={rounds} />
          <Each in={["pointer","keyboard"]} let="mode">
            <Terminal.WaitForText text="> 356  ✓" />
            <Terminal.Key key="ArrowDown" />
            <Terminal.WaitForText text="> 355  ✓" />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text=">Close" as="close" />
            <Terminal.Screenshot name={"close-"+mode} />
            <If condition={mode === "pointer"}>
              <Terminal.Click at={close} />
              <Else><Terminal.Key key="Enter" /></Else>
            </If>
            <Terminal.WaitForText text="Rounds: choose a round" present={false} />
            <Terminal.WaitForText text="Three handoffs" />
            <Terminal.Click at={rounds} />
          </Each>
          <Terminal.WaitForText text="355  ✓" as="invoice" />
          <Terminal.Click at={invoice} />
          <Terminal.WaitForText text="The invoice totals" />
          <Terminal.Click at={rounds} />
          <Terminal.WaitForText text="> 355  ✓" />
          <Terminal.Key key="End" />
          <Terminal.WaitForText text=">   1  ✓" />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Retained 1" />
          <Terminal.Click at={rounds} />
          <Terminal.WaitForText text=">   1  ✓" />
          <Terminal.Screenshot name="reopened-oldest" />
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>
      </Terminal>
    </TempDir>
  </XMD.Build>
</Test>
