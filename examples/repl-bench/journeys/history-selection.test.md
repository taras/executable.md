<Test name="Live ranges and recorded work across three layouts" timeout="180s">
  <Cwd as="checkout" />
  <XMD.Build checkout={checkout}>
    <Terminal columns={160} rows={36}>
      <XMD.Repl expectExit={true} as="seed">
        <Terminal.WaitForText text="Ready for Round 1" />
        <Terminal.Key key="Ctrl+C" />
      </XMD.Repl>
      <Let as="home" value={seed.resume.home} />
      <Let as="location" value={seed.location} />

      ```sh exec
      cd "{checkout}/examples/repl-bench/fixtures"
      deno run --allow-all --node-modules-dir=manual --cached-only --frozen --config "{checkout}/deno.json" "{checkout}/examples/repl-bench/fixtures/seed-history.ts" "{home}" "{location}" 155
      ```

      <XMD.Repl resume={seed.resume} expectExit={true} as="closed">
        <Repl.Focus.History />
        <Terminal.Key key="ArrowRight" />
        <Terminal.WaitForText text="> 1 ✓" row={35} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Round 1" row={35} />
        <Repl.Focus.History />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="> 1 ✓" row={35} />
        <Each in={[{cols:160, rows:36},{cols:120,rows:30},{cols:72,rows:20}]} let="size">
          <Terminal.Resize columns={size.cols} rows={size.rows} />
          <Repl.Focus.History />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="146–155" row={size.rows-1} />
          <Terminal.WaitForText text="Positions" row={size.rows-1} as="positions" />
          <Terminal.Click at={positions} />
          <Terminal.WaitForText text="Entry 155 admitted" />
          <Terminal.WaitForText text="[Rounds]" present={false} />
          <Terminal.Screenshot name={"positions-"+size.cols} format="png" />
          <Terminal.Key key="Escape" />
          <Terminal.WaitForText text="[close]" present={false} />
          <Repl.Focus.History />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="146–155" row={size.rows-1} as="restoredRange" />
          <Terminal.Click at={restoredRange} />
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
          <Terminal.WaitForText text=">Round 155" row={size.rows-1} as="launcher" />
          <Terminal.WaitForText text={sixthLine} as="anchor" />
          <If condition={size.cols === 160}>
            <Terminal.Click at={launcher} />
            <Else><Terminal.Key key="Enter" /></Else>
          </If>
          <Terminal.WaitForText text="> 155" row={size.rows-1} />
          <Repl.Focus.History />
          <Terminal.Key key="Enter" />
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
          <Terminal.WaitForText text="Round 145" row={size.rows-1} as="back" />
          <Terminal.Click at={back} />
          <Terminal.WaitForText text="> 145" row={size.rows-1} />
          <Terminal.WaitForText text="Step 2 ·" />
          <Terminal.Key key="ArrowLeft" />
          <Terminal.WaitForText text="> 144" row={size.rows-1} />
          <Terminal.WaitForText text="145/155" />
          <Terminal.WaitForText text="cart.md" />
          <Terminal.Screenshot name={"browse-from-145-"+size.cols} />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="144/155" />
          <Terminal.WaitForText text="Round 144" row={size.rows-1} as="back144" />
          <Terminal.Click at={back144} />
          <Terminal.WaitForText text="143" row={size.rows-1} as="empty" />
          <Terminal.Click at={empty} />
          <Terminal.WaitForText text="No recorded steps" row={size.rows-1} />
          <Terminal.WaitForText text="M cart.md" />
          <Terminal.Screenshot name={"empty-"+size.cols} />
          <Repl.Focus.History />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="> 143" row={size.rows-1} />
        </Each>
        <Terminal.WaitForText text="> 143" row={19} />
        <Repl.Focus.History />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="56–65" row={19} present={false} />
        <Terminal.WaitForText text="‹" row={19} as="olderPage1" />
        <Terminal.Click at={olderPage1} />
        <Terminal.WaitForText text="> 106–115" row={19} />
        <Terminal.WaitForText text="‹" row={19} as="olderPage2" />
        <Terminal.Click at={olderPage2} />
        <Terminal.WaitForText text="> 56–65" row={19} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="> 65" row={19} />
        <Terminal.WaitForText text="56" row={19} as="oldChip" />
        <Terminal.Click at={oldChip} />
        <Terminal.WaitForText text="Round 56 · ✓ completed" />
        <Terminal.WaitForText text="Cart review 56" />
        <Terminal.WaitForText text="56/155" />
        <Terminal.WaitForText text="Round 56" row={19} />
        <Repl.Focus.History />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="> 56" row={19} />
        <Repl.Focus.History />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="136–145" row={19} as="backRange" />
        <Terminal.Click at={backRange} />
        <Terminal.WaitForText text="> 145" row={19} as="cart" />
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
          <Terminal.WaitForText text="Ready for Round 1" />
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
          <Terminal.WaitForText text="Round 9 running" row={0} />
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
          <Terminal.WaitForText text="Round 7" row={35} as="back" />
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
            <Terminal.WaitForText text={"Round "+round.id} row={35} as="back" />
            <Terminal.Click at={back} />
            <Terminal.WaitForText text={"> "+round.id} row={35} />
          </Each>
          <Each in={[{id:2, keys:["ArrowLeft"], output:"Three handoffs"}, {id:1, keys:["ArrowLeft"], output:"The invoice totals"}, {id:3, keys:["ArrowRight","ArrowRight"], output:"All parcels"}]} let="round">
            <Each in={round.keys} let="key"><Terminal.Key key={key} /></Each>
            <Terminal.WaitForText text={"> "+round.id} row={35} />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text={round.output} />
            <Terminal.WaitForText text={"Round "+round.id} row={35} as="back" />
            <Terminal.Click at={back} />
          </Each>
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>
      </Terminal>
    </TempDir>
  </XMD.Build>
</Test>


<Test name="A three-digit running Round stays visible" timeout="180s">
  <Cwd as="checkout" />
  <XMD.Build checkout={checkout}>
    <TempDir>

      <Terminal columns={160} rows={36}>
        <XMD.Repl expectExit={true} as="seed">
          <Terminal.WaitForText text="Ready for Round 1" />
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
          <Terminal.WaitForText text="Round 357" row={35} />
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>
      </Terminal>
    </TempDir>
  </XMD.Build>
</Test>

<Test name="Return to live head and cold reopen without provider calls or repeated effects" timeout="180s">
  <Cwd as="checkout" />
  <XMD.Build checkout={checkout}>
    <TempDir>
      ```sh exec silent
      git init -q
      ```
      <Let as="cartText" value={"Line 1: alpha\nLine 2: beta\nLine 3: gamma\n"} />
      <File path="cart.md">{cartText}</File>
      <ReplBench.SidekickProvider.Record>
        <Terminal columns={160} rows={36}>
          <XMD.Repl sidekick-agent="bench-session-peer" expectExit={true} as="closed">
            <Terminal.Focus target="sidekick-composer" />
            <Terminal.Type text="Check the subtotal." />
            <Terminal.Region name="sidekick-composer">
              <Terminal.WaitForText text="Check the subtotal." />
            </Terminal.Region>
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="[S] Subtotal acknowledged." count={2} />
            <Terminal.WaitForText text="[S] working" present={false} />
            <Terminal.Region name="sidekick-composer">
              <Terminal.WaitForText text="Send sidekick a message" />
            </Terminal.Region>
            <Terminal.Focus target="sidekick-composer" />
            <Terminal.Type text="keep sidekick note" />
            <Terminal.Region name="sidekick-composer">
              <Terminal.WaitForText text="keep sidekick note" />
            </Terminal.Region>
            <Let as="doc1" value={'<File path="cart.md" as="cart" />\n```sh exec\necho ran >> effect.log\n```\n<Output>Saved {cart}</Output>'} />
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.Type text={doc1} />
            <Terminal.WaitForText text="</Output>" />
            <Terminal.WaitForText text="Discard" as="bar1" />
            <Terminal.WaitForText text="Submit" row={bar1.row} as="submit1" />
            <Terminal.Click at={submit1} />
            <Terminal.WaitForText text="1 ✓" row={35} />
            <Terminal.WaitForText text="Saved Line 1: alpha" />
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.Type text="<Output>Second round receipt.</Output>" />
            <Terminal.WaitForText text="</Output>" />
            <Terminal.WaitForText text="Discard" as="bar2" />
            <Terminal.WaitForText text="Submit" row={bar2.row} as="submit2" />
            <Terminal.Click at={submit2} />
            <Terminal.WaitForText text="2 ✓" row={35} />
            <Terminal.WaitForText text="Second round receipt." />
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.Type text="keep round draft" />
            <Terminal.WaitForText text="keep round draft" />
            <Repl.Focus.SelectedWork />
            <Terminal.WaitForText text="Second round receipt." />
            <Repl.Focus.History />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="Positions" row={35} as="inlinePositions" />
            <Terminal.Click at={inlinePositions} />
            <Terminal.WaitForText text="1 · Entry 1 admitted" as="firstCheckpoint" />
            <Terminal.Click at={firstCheckpoint} />
            <Terminal.WaitForText text="[live]" row={35} />
            <Terminal.WaitForText text="reading earlier" row={35} />
            <Terminal.Key key="Escape" />
            <Terminal.WaitForText text=">History" row={35} />
            <Terminal.WaitForText text="[live]" row={35} as="liveControl" />
            <Terminal.Click at={liveControl} />
            <Terminal.WaitForText text="[live]" row={35} present={false} />
            <Terminal.WaitForText text="reading earlier" row={35} present={false} />
            <Terminal.WaitForText text="HEAD · SETTLED" row={35} />
            <Terminal.WaitForText text="[S] Subtotal acknowledged." count={2} />
            <Terminal.Region name="sidekick-composer">
              <Terminal.WaitForText text="keep sidekick note" />
            </Terminal.Region>
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="keep round draft" />
            <Repl.Focus.SelectedWork />
            <ReplBench.SidekickProvider.Requests includeSetup={true} as="beforeReopen" />
            <AssertEquals actual={beforeReopen.map((r) => [r.method, r.status ?? null])} expected={[["session/new", null], ["session/prompt", "completed"]]} />
            <Terminal.WaitForText text="1 ✓" row={35} as="roundOne" />
            <Terminal.Click at={roundOne} />
            <Terminal.WaitForText text="> source" row={35} />
            <Terminal.Key key="ArrowRight" />
            <Terminal.WaitForText text="> File" row={35} />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="Step 2 · File" />
            <Terminal.WaitForText text="read cart.md · 3 lines" />
            <Terminal.Key key="Ctrl+C" />
          </XMD.Repl>
          <AssertStringIncludes actual={new URL(closed.location).pathname} expected="/entries/entry-1" />
          <AssertEquals actual={new URL(closed.location).searchParams.get("draft")} expected="keep round draft" />
          <AssertEquals actual={new URL(closed.location).searchParams.get("step") !== null} expected={true} />
          <File path="effect.log" as="effectBefore" />
          <AssertEquals actual={effectBefore} expected={"ran\n"} />
          <File path="cart.md">MUTATED AFTER RUN</File>
          <XMD.Repl resume={closed.resume} sidekick-agent="bench-session-peer" expectExit={true} as="reopened">
            <Terminal.WaitForText text="Step 2 · File" />
            <Terminal.WaitForText text="read cart.md · 3 lines" />
            <Terminal.WaitForText text="[S] Subtotal acknowledged." count={2} />
            <Terminal.WaitForText text="1 ✓" row={35} as="reopenOne" />
            <Terminal.Click at={reopenOne} />
            <Terminal.WaitForText text="Round 1 · ✓ completed" />
            <Terminal.WaitForText text="Saved Line 1: alpha" />
            <Terminal.WaitForText text="MUTATED AFTER RUN" present={false} />
            <Terminal.WaitForText text="SIDEKICK" row={1} as="sidekickTab" />
            <Terminal.WaitForText text="Source" row={2} as="sourceTab" />
            <Terminal.Click at={sourceTab} />
            <Terminal.WaitForText text={'<File path="cart.md"'} as="filePathRow" />
            <Terminal.WaitForText text={'as="cart" />'} row={filePathRow.row + 1} as="fileAsRow" />
            <AssertEquals actual={filePathRow.row > sourceTab.row && filePathRow.column >= sourceTab.column && filePathRow.column < sidekickTab.column} expected={true} />
            <AssertEquals actual={fileAsRow.column >= sourceTab.column && fileAsRow.column < sidekickTab.column} expected={true} />
            <ReplBench.SidekickProvider.Requests includeSetup={true} as="afterReopen" />
            <AssertEquals actual={afterReopen.map((r) => [r.method, r.status ?? null])} expected={[["session/new", null], ["session/prompt", "completed"]]} />
            <Terminal.Key key="Ctrl+C" />
          </XMD.Repl>
          <File path="effect.log" as="effectAfter" />
          <AssertEquals actual={effectAfter} expected={"ran\n"} />
        </Terminal>
      </ReplBench.SidekickProvider.Record>
    </TempDir>
  </XMD.Build>
</Test>
