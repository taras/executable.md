<Test name="Live ranges and recorded work across three layouts" timeout="180s">
  <Cwd as="checkout" />
  <XMD.Build checkout={checkout}>
    <Terminal columns={160} rows={36}>
      <XMD.Repl expectExit={true} as="seed">
        <Terminal.WaitForText text="Ready for Entry 1" />
        <Terminal.Key key="Ctrl+C" />
      </XMD.Repl>
      <Let as="home" value={seed.resume.home} />
      <Let as="location" value={seed.location} />

      ```sh exec
      cd "{checkout}/examples/repl-bench/fixtures"
      deno run --allow-all --node-modules-dir=manual --cached-only --frozen --config "{checkout}/deno.json" "{checkout}/examples/repl-bench/fixtures/seed-history.ts" "{home}" "{location}" 155
      ```

      <XMD.Repl resume={seed.resume} expectExit={true} as="closed">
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
          <Let as="sixthLine" value={size.cols === 120 ? "6: verify" : "case 6"} />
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
          <Terminal.WaitForText text="Enclosing" />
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
      <XMD.Repl resume={closed.resume} expectExit={true} as="editor">
        <Terminal.WaitForText text="Step 2 · File" />
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text="Check the cart total." />
        <Terminal.WaitForText text="Check the cart total." />
        <Terminal.Key key="Ctrl+C" />
      </XMD.Repl>
      <XMD.Repl resume={editor.resume}>
        <Terminal.WaitForText text="> New round draft" />
        <Terminal.WaitForText text="Check the cart total." />
      </XMD.Repl>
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
      <AssertStringIncludes actual={latest.location} expected="/entries/entry-155?view=output" />
    </Terminal>

  </XMD.Build>
</Test>

<Test name="A later completion preserves the live Round reading" timeout="180s">
  <Cwd as="checkout" />
  <XMD.Build checkout={checkout}>
    <TempDir>

      <Terminal columns={160} rows={36}>
        <XMD.Repl expectExit={true} as="seed">
          <Terminal.WaitForText text="Ready for Entry 1" />
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>
        <Let as="home" value={seed.resume.home} />
        <Let as="location" value={seed.location} />

        ```sh exec
        deno run --allow-all --node-modules-dir=manual --cached-only --frozen --config "{checkout}/deno.json" "{checkout}/examples/repl-bench/fixtures/seed-history.ts" "{home}" "{location}" 8
        ```

        <XMD.Repl resume={seed.resume} expectExit={true} as="closed">
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={'```sh exec\necho Holding; while [ ! -f round-release ]; do sleep 0.05; done; echo "It now starts at 0. cart.md: +1 −1."\n```'} />
          <Terminal.WaitForText text="Discard" as="bar" />
          <Terminal.WaitForText text="Submit" row={bar.row} as="submit" />
          <Terminal.Click at={submit} />
          <Terminal.WaitForText text="Entry 9 running" row={0} />
          <Terminal.WaitForText text="9 ⠋" row={35} />
          <Terminal.WaitForText text="7 ✓" row={35} as="seven" />
          <Terminal.Click at={seven} />
          <Terminal.WaitForText text="Round 7 · ✓ completed" />
          <Terminal.WaitForText text="Source" row={2} as="source" />
          <Terminal.Click at={source} />
          <Terminal.WaitForText text="Review case 6" as="six" />
          <Terminal.Scroll at={six} delta={1} />
          <Terminal.WaitForText text="Review case 1:" present={false} />
          <Terminal.WaitForText text="Review case 6" as="anchor" />
          <Terminal.WaitForText text="ROUND 7" row={35} as="back" />
          <Terminal.Click at={back} />
          <Terminal.WaitForText text="> 7" row={35} />
          <Terminal.WaitForText text="9 ⠋" row={35} />
          <File path="round-release">release</File>
          <Terminal.WaitForText text="9 ✓" row={35} as="nine" />
          <Terminal.WaitForText text="> 7" row={35} />
          <Terminal.WaitForText text="Review case 6" row={anchor.row} />
          <Terminal.WaitForText text="Round 7 · ✓ completed" />
          <Terminal.WaitForText text="7/9" />
          <Terminal.Screenshot name="round-seven-after-completion" />
          <Terminal.Click at={nine} />
          <Terminal.WaitForText text="Round 9 · ✓ completed" />
          <Terminal.WaitForText text="It now starts at 0." />
          <Terminal.WaitForText text="9/9" />
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>
        <AssertStringIncludes actual={closed.location} expected="/entries/entry-9?view=output" />
      </Terminal>
    </TempDir>
  </XMD.Build>
</Test>

<Test name="Choose among three Rounds by keyboard and pointer" timeout="180s">
  <Cwd as="checkout" />
  <XMD.Build checkout={checkout}>
    <TempDir>

      <Terminal columns={160} rows={36}>
        <XMD.Repl expectExit={true} as="closed">
          <Each in={[{id:1, message:"The invoice totals match the saved checkout."}, {id:2, message:"Three handoffs are staged for publication."}, {id:3, message:"All parcels are ready."}]} let="round">
            <Let as="doc" value={"<Output>"+round.message+"</Output>"} />
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.Type text={doc} />
            <Terminal.WaitForText text="Discard" as="bar" />
            <Terminal.WaitForText text="Submit" row={bar.row} as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text={round.id+" ✓"} row={35} />
            <Terminal.WaitForText text={round.message.split(" ").slice(0,2).join(" ")} />
          </Each>
          <Each in={[{id:1, output:"The invoice totals"}, {id:2, output:"Three handoffs"}, {id:3, output:"All parcels"}]} let="round">
            <Terminal.WaitForText text={round.id+" ✓"} row={35} as="chip" />
            <Terminal.Click at={chip} />
            <Terminal.WaitForText text={round.output} />
            <Terminal.WaitForText text={"ROUND "+round.id} row={35} as="back" />
            <Terminal.Click at={back} />
            <Terminal.WaitForText text={"> "+round.id} row={35} />
          </Each>
          <Each in={[{id:2, keys:["ArrowLeft"], output:"Three handoffs"}, {id:1, keys:["ArrowLeft"], output:"The invoice totals"}, {id:3, keys:["ArrowRight","ArrowRight"], output:"All parcels"}]} let="round">
            <Each in={round.keys} let="key"><Terminal.Key key={key} /></Each>
            <Terminal.WaitForText text={"> "+round.id} row={35} />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text={round.output} />
            <Terminal.WaitForText text={"ROUND "+round.id} row={35} as="back" />
            <Terminal.Click at={back} />
          </Each>
          <Terminal.WaitForText text="Rounds" row={1} as="rounds" />
          <Terminal.Click at={rounds} />
          <Terminal.WaitForText text="> 3  ✓" />
          <Terminal.Key key="End" />
          <Terminal.WaitForText text="> 1  ✓" />
          <Terminal.Key key="Home" />
          <Terminal.WaitForText text="> 3  ✓" />
          <Terminal.Key key="ArrowDown" />
          <Terminal.WaitForText text="> 2  ✓" />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Three handoffs" />
          <Terminal.WaitForText text="ROUND 3" row={35} present={false} />
          <Terminal.Click at={rounds} />
          <Terminal.WaitForText text="> 2  ✓" />
          <Terminal.Key key="ArrowDown" />
          <Terminal.WaitForText text="> 1  ✓" />
          <Terminal.Key key="Escape" />
          <Terminal.WaitForText text="Three handoffs" />
          <Terminal.Click at={rounds} />
          <Each in={["pointer","keyboard"]} let="mode">
            <Terminal.WaitForText text="> 2  ✓" />
            <Terminal.Key key="ArrowDown" />
            <Terminal.WaitForText text="> 1  ✓" />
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
          <Terminal.WaitForText text="1  ✓" as="invoice" />
          <Terminal.Click at={invoice} />
          <Terminal.WaitForText text="The invoice totals" />
          <Terminal.Click at={rounds} />
          <Terminal.WaitForText text="> 1  ✓" />
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>
      </Terminal>
    </TempDir>
  </XMD.Build>
</Test>


<Test name="A three-digit running Round stays visible and the picker retains cancelled Round 6" timeout="180s">
  <Cwd as="checkout" />
  <XMD.Build checkout={checkout}>
    <TempDir>

      <Terminal columns={160} rows={36}>
        <XMD.Repl expectExit={true} as="seed">
          <Terminal.WaitForText text="Ready for Entry 1" />
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>
        <Let as="home" value={seed.resume.home} />
        <Let as="location" value={seed.location} />

        ```sh exec
        deno run --allow-all --node-modules-dir=manual --cached-only --frozen --config "{checkout}/deno.json" "{checkout}/examples/repl-bench/fixtures/seed-history.ts" "{home}" "{location}" 356
        ```

        <XMD.Repl resume={seed.resume} expectExit={true} as="closed">
          <Let as="doc" value={'```sh exec\nwhile [ ! -f release-last ]; do sleep 0.05; done\n```\n<Output>Retained 357</Output>'} />
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={doc} />
          <Terminal.WaitForText text="Discard" as="bar" />
          <Terminal.WaitForText text="Submit" row={bar.row} as="submit" />
          <Terminal.Click at={submit} />
          <Terminal.WaitForText text="357 ⠋" row={35} />
          <Terminal.Resize columns={72} rows={20} />
          <Terminal.WaitForText text="357 ⠋" row={19} />
          <Terminal.WaitForText text="HEAD · LIVE" row={19} />
          <Terminal.Screenshot name="running-newest-narrow" />
          <File path="release-last">release</File>
          <Terminal.WaitForText text="357 ✓" row={19} />
          <Terminal.Resize columns={160} rows={36} />
          <Terminal.WaitForText text="357 ✓" row={35} as="tip" />
          <Terminal.Click at={tip} />
          <Terminal.WaitForText text="ROUND 357" row={35} />
          <Terminal.WaitForText text="Rounds" row={1} as="rounds" />
          <Terminal.Click at={rounds} />
          <Terminal.WaitForText text="> 357  ✓" as="newest" />
          <Terminal.WaitForText text="356  ✓" row={newest.row+1} />
          <Terminal.WaitForText text="355  ✓" row={newest.row+2} />
          <Terminal.Key key="End" />
          <Terminal.WaitForText text=">   1  ✓" />
          <Terminal.WaitForText text="  6  -" />
          <Terminal.Screenshot name="oldest-visible" />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Cart review 1" />
          <Terminal.Click at={rounds} />
          <Terminal.WaitForText text=">   1  ✓" />
          <Terminal.Screenshot name="reopened-oldest" />
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>
      </Terminal>
    </TempDir>
  </XMD.Build>
</Test>

<Each in={[{cols:160, rows:36, count:22}, {cols:120, rows:30, count:18}, {cols:72, rows:20, count:10}]} let="size">
  <Test name={"Reopening reveals the first offscreen Round at "+size.cols+" columns"} timeout="90s">
    <Cwd as="checkout" />
    <XMD.Build checkout={checkout}>
      <Terminal columns={size.cols} rows={size.rows}>
        <XMD.Repl expectExit={true} as="seed">
          <Terminal.WaitForText text="Ready for Entry 1" />
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>
        <Let as="home" value={seed.resume.home} />
        <Let as="location" value={seed.location} />
        <Let as="count" value={size.count} />

        ```sh exec
        deno run --allow-all --node-modules-dir=manual --cached-only --frozen --config "{checkout}/deno.json" "{checkout}/examples/repl-bench/fixtures/seed-history.ts" "{home}" "{location}" {count}
        ```

        <XMD.Repl resume={seed.resume}>
          <Terminal.WaitForText text="Rounds" as="rounds" />
          <Terminal.Click at={rounds} />
          <Terminal.WaitForText text={"> "+count+"  ✓"} />
          <Terminal.WaitForText text="  2  ✓" />
          <Terminal.WaitForText text="  1  ✓" present={false} />
          <Terminal.Key key="End" />
          <Terminal.WaitForText text=">  1  ✓" />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Round 1 · ✓ completed" />
          <Terminal.WaitForText text="Cart review" />
          <Terminal.Click at={rounds} />
          <Terminal.WaitForText text=">  1  ✓" />
          <Terminal.Screenshot name={"picker-overflow-"+size.cols} />
        </XMD.Repl>
      </Terminal>
    </XMD.Build>
  </Test>
</Each>
