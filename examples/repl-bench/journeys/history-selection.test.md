<Test name="Round numbers read Source and Output, open steps and return Live across 155 Rounds" timeout="900s">
  <Cwd as="checkout" />
  <XMD.Build checkout={checkout}>
    <TempDir>
      <Terminal columns={160} rows={36}>
        <XMD.Repl expectExit={true} as="seed">
          <Terminal.WaitForText text="HEAD · EMPTY" />
          <Terminal.WaitForText text="XMD REPL" row={0} endOfLine={true} />
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>
        <Let as="home" value={seed.resume.home} />
        <Let as="location" value={seed.location} />
        <File path="ledger-148.md">QX-148-7731</File>

        ```sh exec
        git init -q
        cp "{checkout}/examples/repl-bench/fixtures/cart.md" cart.md
        deno run --allow-all --node-modules-dir=manual --cached-only --frozen --config "{checkout}/deno.json" "{checkout}/examples/repl-bench/fixtures/seed-history.ts" "{home}" "{location}" 155
        ```

        <Each in={[{cols:160, rows:36}, {cols:72, rows:20}]} let="size">
          <Let as="last" value={size.rows - 1} />
          <Terminal.Resize columns={size.cols} rows={size.rows} />
          <XMD.Repl resume={seed.resume} expectExit={true} as="chosen">
            {/* At the head the row names nothing chosen, and the newest Round is Live alone. */}
            <Terminal.WaitForText text="History" row={last} />
            <Terminal.WaitForText text="155 Live ✓" row={last} count={1} />
            <Terminal.WaitForText text="155 ✓" present={false} />
            {/* The pointer pages back until Round 148 is drawn, then reads its Source. */}
            <Loop max={40}>
              <Try>
                <Terminal.WaitForText text="148 ✓" row={last} timeout="300ms" />
                <Break />
                <Catch>
                  <Terminal.WaitForText text="‹" row={last} as="older" />
                  <Terminal.Click at={older} />
                  <Sleep duration="400ms" />
                </Catch>
              </Try>
            </Loop>
            <Terminal.WaitForText text="148 ✓" row={last} as="n148" />
            <Terminal.Click at={n148} />
            <Terminal.WaitForText text="Round 148" focused={true} row={last} />
            <Terminal.WaitForText text="Round 148 · ✓ completed" />
            <Terminal.WaitForText text="148/155" />
            <Terminal.WaitForText text={'<File path="ledger-148.md"'} />
            <Terminal.WaitForText text="QX-148-7731" present={false} />
            <Terminal.Screenshot name={"source-148-" + size.cols} />
            <Loop max={3}>
              <Try>
                <Terminal.WaitForText text="149 ✓" row={last} timeout="300ms" />
                <Break />
                <Catch>
                  <Terminal.WaitForText text="›" row={last} as="newer" />
                  <Terminal.Click at={newer} />
                  <Sleep duration="400ms" />
                </Catch>
              </Try>
            </Loop>
            <Terminal.WaitForText text="149 ✓" row={last} as="n149" />
            <Terminal.Click at={n149} />
            <Terminal.WaitForText text="Round 149" focused={true} row={last} />
            <Terminal.WaitForText text="Round 149 · ✓ completed" />
            <Terminal.WaitForText text="const weight = 40 + 2;" />
            <Terminal.WaitForText text="weighs 42 kg" present={false} />
            {/* Output is the same Round's other reading. */}
            <Terminal.WaitForText text="Source" as="tabs" />
            <Terminal.WaitForText text="Output" row={tabs.row} as="outputTab" />
            <Terminal.Click at={outputTab} />
            <Terminal.WaitForText text="weighs 42 kg" />
            <Terminal.WaitForText text="const weight = 40 + 2;" present={false} />
            {/* The keyboard reaches the same numbers from the heading. Moving reads nothing; Enter reads Source. */}
            <Repl.Focus.History />
            <Terminal.WaitForText text="Round 149" focused={true} row={last} />
            <Terminal.Key key="ArrowRight" />
            <Terminal.WaitForText text="149 ✓" focused={true} row={last} />
            <Terminal.Key key="ArrowLeft" />
            <Terminal.WaitForText text="148 ✓" focused={true} row={last} />
            <Terminal.WaitForText text="weighs 42 kg" />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="Round 148" focused={true} row={last} />
            <Terminal.WaitForText text="Round 148 · ✓ completed" />
            <Terminal.WaitForText text={'<File path="ledger-148.md"'} />
            <Terminal.WaitForText text="QX-148-7731" present={false} />
            <Terminal.Key key="ArrowRight" />
            <Terminal.WaitForText text="148 ✓" focused={true} row={last} />
            <Terminal.Key key="ArrowRight" />
            <Terminal.WaitForText text="149 ✓" focused={true} row={last} />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="Round 149" focused={true} row={last} />
            <Terminal.WaitForText text="const weight = 40 + 2;" />
            {/* The heading shows the chosen Round's steps on the line above and puts them away. */}
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="No recorded steps" row={last - 1} />
            <Terminal.WaitForText text="Round 149 · ✓ completed" />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="No recorded steps" present={false} />
            <Terminal.Key key="Ctrl+C" />
          </XMD.Repl>
          <AssertStringIncludes actual={chosen.location} expected="/entries/entry-149?view=source" />

          {/* A saved Source location reopens to Source, and a saved Output location to Output. */}
          <XMD.Repl resume={chosen.resume} expectExit={true} as="output">
            <Terminal.WaitForText text="Round 149 · ✓ completed" />
            <Terminal.WaitForText text="const weight = 40 + 2;" />
            <Terminal.WaitForText text="weighs 42 kg" present={false} />
            <Terminal.WaitForText text="Source" as="tabs" />
            <Terminal.WaitForText text="Output" row={tabs.row} as="outputTab" />
            <Terminal.Click at={outputTab} />
            <Terminal.WaitForText text="weighs 42 kg" />
            <Terminal.Key key="Ctrl+C" />
          </XMD.Repl>
          <AssertStringIncludes actual={output.location} expected="/entries/entry-149?view=output" />

          <XMD.Repl resume={output.resume} expectExit={true} as="stepped">
            <Terminal.WaitForText text="Round 149 · ✓ completed" />
            <Terminal.WaitForText text="weighs 42 kg" />
            <Terminal.WaitForText text="const weight = 40 + 2;" present={false} />
            {/* Two clicks on one number read it and then open its steps above the numbers. */}
            <Loop max={3}>
              <Try>
                <Terminal.WaitForText text="148 ✓" row={last} timeout="300ms" />
                <Break />
                <Catch>
                  <Terminal.WaitForText text="‹" row={last} as="older" />
                  <Terminal.Click at={older} />
                  <Sleep duration="400ms" />
                </Catch>
              </Try>
            </Loop>
            <Terminal.WaitForText text="148 ✓" row={last} as="twice" />
            <Terminal.Click at={twice} />
            <Terminal.Click at={twice} />
            <Terminal.WaitForText text="File" row={last - 1} />
            <Terminal.WaitForText text="Round 148 · ✓ completed" />
            <Terminal.WaitForText text={'<File path="ledger-148.md"'} />
            <Terminal.WaitForText text="148 ✓" row={last} />
            <Terminal.Screenshot name={"steps-148-" + size.cols} />
            {/* Moving onto File reads nothing; activating it reads that recorded step. */}
            <Terminal.WaitForText text="Round 148" focused={true} row={last} />
            <Terminal.Key key="ArrowUp" />
            <Terminal.WaitForText text="source" focused={true} row={last - 1} />
            <Terminal.Key key="ArrowRight" />
            <Terminal.WaitForText text="File" focused={true} row={last - 1} />
            <Terminal.WaitForText text="Step 2 ·" present={false} />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="Step 2 · File" />
            <Terminal.WaitForText text="read ledger-148.md · 1" />
            <Terminal.Screenshot name={"file-148-" + size.cols} />
            <Terminal.Key key="Ctrl+C" />
          </XMD.Repl>
          <AssertStringIncludes actual={stepped.location} expected="/entries/entry-148?step=" />

          <XMD.Repl resume={stepped.resume} expectExit={true} as="editor">
            <Terminal.WaitForText text="Step 2 · File" />
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.Type text="Check the ledger seal." />
            <Terminal.WaitForText text="Check the ledger seal." />
            <Terminal.Key key="Ctrl+C" />
          </XMD.Repl>
          {/* A draft opened from a step's location reopens with its text, beside the steps it left. */}
          <AssertEquals actual={new URL(editor.location).searchParams.get("draft")} expected="Check the ledger seal." />
          <XMD.Repl resume={editor.resume} expectExit={true}>
            <Terminal.WaitForText text="New round draft" />
            <Terminal.WaitForText text="Check the ledger seal." />
            <Terminal.Key key="Ctrl+C" />
          </XMD.Repl>

          {/* The file changes; the reopened step still reads what Round 148 recorded. */}
          <File path="ledger-148.md">MUTATED AFTER RUN</File>
          <XMD.Repl resume={stepped.resume} expectExit={true} as="live">
            <Terminal.WaitForText text="Step 2 · File" />
            <Terminal.WaitForText text="read ledger-148.md · 1" />
            <Terminal.WaitForText text="File" row={last - 1} />
            <Terminal.WaitForText text="return" row={last - 1} as="returned" />
            <Terminal.Click at={returned} />
            <Terminal.WaitForText text="QX-148-7731" />
            <Terminal.WaitForText text="MUTATED AFTER RUN" present={false} />
            {/* Live reads the newest Round and holds focus through a resize and after focus moves. */}
            <Terminal.WaitForText text="155 Live ✓" row={last} as="liveControl" />
            <Terminal.Click at={liveControl} />
            <Terminal.WaitForText text="155 Live ✓" focused={true} row={last} />
            <Terminal.WaitForText text="Round 155 · ✓ completed" />
            <Terminal.WaitForText text="Requested changes:" />
            <Terminal.WaitForText text="<Output>Requested" present={false} />
            <Terminal.WaitForText text="Round 155" row={last} />
            <Terminal.WaitForText text="return" row={last - 1} present={false} />
            <Terminal.Screenshot name={"live-155-" + size.cols} />
            <Terminal.Resize columns={120} rows={30} />
            <Terminal.WaitForText text="155 Live ✓" focused={true} row={29} />
            <Terminal.Screenshot name={"live-155-120-from-" + size.cols} />
            <Terminal.Resize columns={size.cols} rows={size.rows} />
            <Terminal.WaitForText text="155 Live ✓" focused={true} row={last} />
            <Repl.Focus.SelectedWork />
            <Terminal.WaitForText text="155 Live" focused={true} present={false} />
            <Terminal.WaitForText text="155 Live ✓" row={last} count={1} />
            {/* Left and Right walk every earlier Round once each way, across every page, reading nothing. */}
            <Repl.Focus.History />
            <Terminal.WaitForText text="Round 155" focused={true} row={last} />
            <Terminal.Key key="ArrowRight" />
            <Terminal.WaitForText text="154 ✓" focused={true} row={last} />
            <Each in={Array.from({length:153}, (_, i) => 153 - i)} let="n">
              <Terminal.Key key="ArrowLeft" />
              <Terminal.WaitForText text={n + " ✓"} focused={true} row={last} />
              <Terminal.WaitForText text="155 Live ✓" row={last} count={1} />
            </Each>
            <Terminal.WaitForText text="‹" row={last} present={false} />
            <Terminal.WaitForText text="Round 155 · ✓ completed" />
            <Terminal.WaitForText text="Requested changes:" />
            <Terminal.Screenshot name={"oldest-page-" + size.cols} />
            <Each in={Array.from({length:153}, (_, i) => i + 2)} let="n">
              <Terminal.Key key="ArrowRight" />
              <Terminal.WaitForText text={n + " ✓"} focused={true} row={last} />
              <Terminal.WaitForText text="155 Live ✓" row={last} count={1} />
            </Each>
            <Terminal.Key key="ArrowRight" />
            <Terminal.WaitForText text="155 Live ✓" focused={true} row={last} />
            <Terminal.WaitForText text="Round 155 · ✓ completed" />
            {/* Live by keyboard, after reading an older Round. */}
            <Terminal.Key key="ArrowLeft" />
            <Terminal.WaitForText text="154 ✓" focused={true} row={last} />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="Round 154 · ✓ completed" />
            <Terminal.WaitForText text="Round 154" focused={true} row={last} />
            <Terminal.Key key="ArrowRight" />
            <Terminal.WaitForText text="154 ✓" focused={true} row={last} />
            <Terminal.Key key="ArrowRight" />
            <Terminal.WaitForText text="155 Live ✓" focused={true} row={last} />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="Round 155 · ✓ completed" />
            <Terminal.WaitForText text="Requested changes:" />
            <Terminal.WaitForText text="<Output>Requested" present={false} />
            {/* The page controls reach both ends too, with one Live on every page. */}
            <Loop max={60}>
              <Try>
                <Terminal.WaitForText text="‹" row={last} as="older" timeout="300ms" />
                <Catch><Break /></Catch>
              </Try>
              <Terminal.Click at={older} />
              {/* The arrow stays where it was on the next page, so the page is let paint before it is looked for again. */}
              <Sleep duration="400ms" />
              <Terminal.WaitForText text="155 Live ✓" row={last} count={1} />
              <Terminal.WaitForText text="Round 155 · ✓ completed" />
            </Loop>
            <Terminal.WaitForText text="‹" row={last} present={false} />
            <Terminal.WaitForText text="›" row={last} />
            <Terminal.Screenshot name={"page-boundary-" + size.cols} />
            <Loop max={60}>
              <Try>
                <Terminal.WaitForText text="›" row={last} as="newer" timeout="300ms" />
                <Catch><Break /></Catch>
              </Try>
              <Terminal.Click at={newer} />
              {/* The arrow stays where it was on the next page, so the page is let paint before it is looked for again. */}
              <Sleep duration="400ms" />
              <Terminal.WaitForText text="155 Live ✓" row={last} count={1} />
              <Terminal.WaitForText text="Round 155 · ✓ completed" />
            </Loop>
            <Terminal.WaitForText text="154 ✓" row={last} />
            <Terminal.WaitForText text="Requested changes:" />
            <Terminal.Key key="Ctrl+C" />
          </XMD.Repl>
          <AssertStringIncludes actual={live.location} expected="/entries/entry-155" />
        </Each>
      </Terminal>
    </TempDir>
  </XMD.Build>
</Test>

<Test name="A later completion preserves the live Round reading" timeout="180s">
  <Cwd as="checkout" />
  <XMD.Build checkout={checkout}>
    <TempDir>

      <Terminal columns={160} rows={36}>
        <XMD.Repl expectExit={true} as="seed">
          <Terminal.WaitForText text="HEAD · EMPTY" />
          <Terminal.WaitForText text="XMD REPL" row={0} endOfLine={true} />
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
          <Terminal.WaitForText text="XMD REPL" row={0} endOfLine={true} />
          <Terminal.WaitForText text="9 Live ⠋" row={35} />
          <Terminal.WaitForText text="7 ✓" row={35} as="seven" />
          <Terminal.Click at={seven} />
          <Terminal.WaitForText text="Round 7 · ✓ completed" />
          <Terminal.WaitForText text="Round 7" focused={true} row={35} />
          <Terminal.WaitForText text="Review case 6" as="six" />
          <Terminal.Scroll at={six} delta={1} />
          <Terminal.WaitForText text="Review case 1:" present={false} />
          <Terminal.WaitForText text="Review case 6" as="anchor" />
          <Terminal.WaitForText text="9 Live ⠋" row={35} />
          <File path="round-release">release</File>
          {/* Live is found once Round 9 has finished settling: until then the controls beside it still move. */}
          <Terminal.WaitForText text="9 Live ✓" />
          <Terminal.WaitForText text="XMD REPL" row={0} endOfLine={true} />
          <Terminal.WaitForText text="9 Live ✓" row={35} as="nine" />
          <Terminal.WaitForText text="Round 7" focused={true} row={35} />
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
            <Terminal.WaitForText text={round.id+" Live ✓"} row={35} />
            <Terminal.WaitForText text={round.message.split(" ").slice(0,2).join(" ")} />
          </Each>
          {/* The pointer reads each earlier number, then Live reads the newest. */}
          <Each in={[{id:1, label:"1 ✓", output:"The invoice totals"}, {id:2, label:"2 ✓", output:"Three handoffs"}, {id:3, label:"3 Live ✓", output:"All parcels"}]} let="round">
            <Terminal.WaitForText text={round.label} row={35} as="chip" />
            <Terminal.Click at={chip} />
            <Terminal.WaitForText text={"Round "+round.id+" · ✓ completed"} />
            <Terminal.WaitForText text={round.output} />
          </Each>
          <Terminal.WaitForText text="3 Live ✓" focused={true} row={35} />
          {/* The keyboard walks the same row: Enter on a number reads it and focuses the heading. */}
          <Terminal.Key key="ArrowLeft" />
          <Terminal.WaitForText text="2 ✓" focused={true} row={35} />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Round 2 · ✓ completed" />
          <Terminal.WaitForText text="Round 2" focused={true} row={35} />
          <Terminal.Key key="ArrowRight" />
          <Terminal.WaitForText text="2 ✓" focused={true} row={35} />
          <Terminal.Key key="ArrowLeft" />
          <Terminal.WaitForText text="1 ✓" focused={true} row={35} />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Round 1 · ✓ completed" />
          <Terminal.WaitForText text="The invoice totals" />
          <Terminal.Key key="ArrowRight" />
          <Terminal.WaitForText text="1 ✓" focused={true} row={35} />
          <Terminal.Key key="ArrowRight" />
          <Terminal.WaitForText text="2 ✓" focused={true} row={35} />
          <Terminal.Key key="ArrowRight" />
          <Terminal.WaitForText text="3 Live ✓" focused={true} row={35} />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Round 3 · ✓ completed" />
          <Terminal.WaitForText text="All parcels" />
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
          <Terminal.WaitForText text="HEAD · EMPTY" />
          <Terminal.WaitForText text="XMD REPL" row={0} endOfLine={true} />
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
          <Terminal.WaitForText text="357 Live ⠋" row={35} />
          <Terminal.Resize columns={72} rows={20} />
          <Terminal.WaitForText text="357 Live ⠋" row={19} />
          <Terminal.WaitForText text="XMD REPL" row={0} endOfLine={true} />
          <Terminal.Screenshot name="running-newest-narrow" />
          <File path="release-last">release</File>
          <Terminal.WaitForText text="357 Live ✓" row={19} />
          <Terminal.WaitForText text="357 Live ✓" />
          <Terminal.WaitForText text="XMD REPL" row={0} endOfLine={true} />
          <Terminal.Resize columns={160} rows={36} />
          <Terminal.WaitForText text="357 Live ✓" row={35} as="tip" />
          <Terminal.Click at={tip} />
          <Terminal.WaitForText text="357 Live ✓" focused={true} row={35} />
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
            <Terminal.WaitForText text="[S] Subtotal acknowledged." count={1} />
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
            <Terminal.WaitForText text="1 Live ✓" row={35} />
            <Terminal.WaitForText text="Saved Line 1: alpha" />
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.Type text="<Output>Second round receipt.</Output>" />
            <Terminal.WaitForText text="</Output>" />
            <Terminal.WaitForText text="Discard" as="bar2" />
            <Terminal.WaitForText text="Submit" row={bar2.row} as="submit2" />
            <Terminal.Click at={submit2} />
            <Terminal.WaitForText text="2 Live ✓" row={35} />
            <Terminal.WaitForText text="Second round receipt." />
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.Type text="keep round draft" />
            <Terminal.WaitForText text="keep round draft" />
            <Repl.Focus.SelectedWork />
            <Terminal.WaitForText text="Second round receipt." />
            <Terminal.WaitForText text="1 ✓" row={35} as="earlierRound" />
            <Terminal.Click at={earlierRound} />
            <Terminal.WaitForText text="Round 1" focused={true} row={35} />
            <Terminal.WaitForText text="2 Live ✓" row={35} as="liveControl" />
            <Terminal.WaitForText text="reading earlier" row={35} present={false} />
            <Terminal.Click at={liveControl} />
            <Terminal.WaitForText text="2 Live ✓" focused={true} row={35} />
            <Terminal.WaitForText text="reading earlier" row={35} present={false} />
            <Terminal.WaitForText text="2 Live ✓" />
            <Terminal.WaitForText text="XMD REPL" row={0} endOfLine={true} />
            <Terminal.WaitForText text="[S] Subtotal acknowledged." count={1} />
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
            <Terminal.WaitForText text="Round 1" focused={true} row={35} />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="File" row={34} />
            <Terminal.Key key="ArrowUp" />
            <Terminal.WaitForText text="source" focused={true} row={34} />
            <Terminal.Key key="ArrowRight" />
            <Terminal.WaitForText text="File" focused={true} row={34} />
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
            <Terminal.WaitForText text="[S] Subtotal acknowledged." count={1} />
            <Terminal.WaitForText text="File" row={34} />
            <Terminal.WaitForText text="1 ✓" row={35} as="reopenOne" />
            <Terminal.Click at={reopenOne} />
            <Terminal.WaitForText text="Round 1 · ✓ completed" />
            <Terminal.WaitForText text="Source" row={2} as="sourceTab" />
            <Terminal.WaitForText text="Output" row={2} as="outputTab" />
            <Terminal.Click at={outputTab} />
            <Terminal.WaitForText text="Saved Line 1: alpha" />
            <Terminal.WaitForText text="MUTATED AFTER RUN" present={false} />
            <Terminal.WaitForText text="SIDEKICK" row={1} as="sidekickTab" />
            <Terminal.Click at={sourceTab} />
            <Terminal.WaitForText text={'<File path="cart.md"'} as="filePathRow" />
            <Terminal.WaitForText text={'as="cart" />'} row={filePathRow.row} as="fileAsRow" />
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
