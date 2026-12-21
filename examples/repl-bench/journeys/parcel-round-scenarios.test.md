<Test name="The wide conversation pane offers Sessions directly beside Transcript" timeout="60s">
  <TempDir>
    <XMD.Repl columns={160} rows={36} waitTimeout="5s">
      <Terminal.Screenshot name="conversation-tabs" />
      <Terminal.WaitForText text="Sessions" row={1} as="sessions" />
      <Terminal.Click at={sessions} />
      <Terminal.WaitForText text="Transcript" row={sessions.row} />
      <Terminal.WaitForText text="All sessions" present={false} />
    </XMD.Repl>
  </TempDir>
</Test>

<Scenario title="List participating sessions under their own Rounds">
  <Given description="Seven submitted parcel Rounds reuse five identities, including two route reviewers.">
    <Cwd as="checkout" />
  </Given>
  <When description="Open Sessions and read the complete list.">
    <Let as="captures">
      <XMD.Build checkout={checkout}>
        <TempDir>
          <Terminal columns={160} rows={36}>
            <XMD.Repl sidekick-agent={checkout+"/examples/repl-bench/fixtures/parcel-private.md"} expectExit={true} as="seed">
              <XMD.Repl.SidekickPrompt text="Keep the loading code private." />
              <Terminal.WaitForText text="Private loading code confirmed." />
              <Terminal.Key key="Ctrl+C" />
            </XMD.Repl>
            <Let as="home" value={seed.resume.home} />
            <Let as="location" value={seed.location} />

            ```sh exec
            deno run --allow-all --node-modules-dir=manual --cached-only --frozen --config "{checkout}/deno.json" "{checkout}/examples/repl-bench/fixtures/reopen-parcels.ts" "{home}" "{location}"
            ```

            <XMD.Repl resume={seed.resume} plugins={[checkout+"/examples/repl-bench/fixtures/parcel-provider.ts"]} waitTimeout="20s">
              <Terminal.WaitForText text="Ready for Round 480" />
              <Terminal.WaitForText text="Sessions" row={1} as="sessions" />
              <Terminal.Click at={sessions} />
              <Terminal.WaitForText text="Claude · label proof" />
              <Terminal.WaitForText text="Round 475" as="group" />
              <Terminal.Screenshot name="observed" />
            </XMD.Repl>
          </Terminal>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="Each exact participant appears once per Round, with one blank row between adjacent groups.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/observed\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <Let as="left" value={screen.split("\n").map(line => line.split("│")[0].trim())} />
    <Let as="groups" value={left.slice(left.findIndex(row => row.includes("Round 473")),left.lastIndexOf("Claude · copy edit")+1)} />
    <AssertEquals actual={groups} expected={["── Round 473","Codex · route review","Claude · label proof","","── Round 474","Codex · route review","Claude · copy edit","","── Round 475","Codex · route review","Codex · route review","Claude · label proof","","── Round 476","Claude · label proof","Claude · copy edit","Codex · Unnamed session","","── Round 477 · × failed","Codex · route review","Claude · label proof","","── Round 478 · ■ interrupted","Codex · route review","Claude · copy edit","","── Round 479","Codex · route review","Claude · label proof","Claude · copy edit"]} />
  </Then>
</Scenario>

<Scenario title="Filter the second duplicate by exact identity">
  <Given description="Two Codex sessions in Round 475 share the authored name route review.">
    <Cwd as="checkout" />
  </Given>
  <When description="Walk to the second duplicate with the keyboard and press Enter.">
    <Let as="captures">
      <XMD.Build checkout={checkout}>
        <TempDir>
          <Terminal columns={160} rows={36}>
            <XMD.Repl sidekick-agent={checkout+"/examples/repl-bench/fixtures/parcel-private.md"} expectExit={true} as="seed">
              <XMD.Repl.SidekickPrompt text="Keep the loading code private." />
              <Terminal.WaitForText text="Private loading code confirmed." />
              <Terminal.Key key="Ctrl+C" />
            </XMD.Repl>
            <Let as="home" value={seed.resume.home} />
            <Let as="location" value={seed.location} />

            ```sh exec
            deno run --allow-all --node-modules-dir=manual --cached-only --frozen --config "{checkout}/deno.json" "{checkout}/examples/repl-bench/fixtures/reopen-parcels.ts" "{home}" "{location}"
            ```

            <XMD.Repl resume={seed.resume} plugins={[checkout+"/examples/repl-bench/fixtures/parcel-provider.ts"]} waitTimeout="20s">
              <Terminal.WaitForText text="Ready for Round 480" />
              <Terminal.WaitForText text="Sessions" row={1} as="sessions" />
              <Terminal.Click at={sessions} />
              <Terminal.WaitForText text="Claude · label proof" />
              <Terminal.WaitForText text="Round 475" as="group" />
              <Terminal.Key key="ArrowDown" />
              <Terminal.WaitForText text="> ── Round 473" />
              <Each in={["Codex · route review","Claude · label proof","── Round 474","Codex · route review","Claude · copy edit","── Round 475","Codex · route review","Codex · route review"]} let="label">
                <Terminal.Key key="ArrowDown" />
                <Terminal.WaitForText text={"> " + label} />
              </Each>
              <Terminal.WaitForText text="> Codex · route review" row={group.row+2} />
              <Terminal.Key key="Enter" />
              <Terminal.WaitForText text="Clear" as="clear" />
              <Terminal.WaitForText text="Codex · route review" row={clear.row} />
              <Terminal.WaitForText text="── Round 479" as="latest" />
              <Terminal.Scroll at={latest} delta={-48} />
              <Terminal.WaitForText text="south Read the south" />
              <Terminal.WaitForText text="south Compare" />
              <Terminal.WaitForText text="Round 473" as="empty" />
              <Terminal.Scroll at={empty} delta={24} />
              <Terminal.WaitForText text="south Confirm" />
              <Terminal.Screenshot name="observed" />
            </XMD.Repl>
          </Terminal>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="The final filtered viewport contains the south pickup witness and the empty 479 divider.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/observed\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <Let as="left" value={screen.split("\n").map(line => line.split("│")[0]).join("\n")} />
    <AssertStringIncludes actual={left} expected="south Confirm" />
    <AssertStringIncludes actual={left} expected="── Round 479" />
    <AssertFalse expr={left.includes("north ")} />
  </Then>
</Scenario>

<Scenario title="Clear the exact-session filter">
  <Given description="South is selected from the two route reviewers in Round 475.">
    <Cwd as="checkout" />
  </Given>
  <When description="Clear the filter at the latest Round, read the first Round, then filter and clear again and open the formerly empty first Round.">
    <Let as="captures">
      <XMD.Build checkout={checkout}>
        <TempDir>
          <Terminal columns={160} rows={36}>
            <XMD.Repl sidekick-agent={checkout+"/examples/repl-bench/fixtures/parcel-private.md"} expectExit={true} as="seed">
              <XMD.Repl.SidekickPrompt text="Keep the loading code private." />
              <Terminal.WaitForText text="Private loading code confirmed." />
              <Terminal.Key key="Ctrl+C" />
            </XMD.Repl>
            <Let as="home" value={seed.resume.home} />
            <Let as="location" value={seed.location} />

            ```sh exec
            deno run --allow-all --node-modules-dir=manual --cached-only --frozen --config "{checkout}/deno.json" "{checkout}/examples/repl-bench/fixtures/reopen-parcels.ts" "{home}" "{location}"
            ```

            <XMD.Repl resume={seed.resume} plugins={[checkout+"/examples/repl-bench/fixtures/parcel-provider.ts"]} waitTimeout="20s">
              <Terminal.WaitForText text="Ready for Round 480" />
              <Terminal.WaitForText text="Sessions" row={1} as="sessions" />
              <Terminal.Click at={sessions} />
              <Terminal.WaitForText text="Claude · label proof" />
              <Terminal.WaitForText text="Round 475" as="group" />
              <Terminal.WaitForText text="Codex · route review" row={group.row+2} as="participant" />
              <Terminal.Click at={participant} />
              <Terminal.WaitForText text="Clear" as="clear" />
              <Terminal.WaitForText text="Codex · route review" row={clear.row} />
              <Terminal.Click at={clear} />
              <Terminal.WaitForText text="── Round 479" as="latest" />
              <Terminal.WaitForText text="[A] north Prepare the final" />
              <Terminal.WaitForText text="north Count" present={false} />
              <Terminal.Scroll at={latest} delta={-200} />
              <Terminal.WaitForText text="[A] north Count" as="saved" />
              <Terminal.Click at={sessions} />
              <Terminal.WaitForText text="Codex · route review" at={participant} />
              <Terminal.Click at={participant} />
              <Terminal.WaitForText text="Codex · route review" row={clear.row} />
              <Terminal.WaitForText text="Clear" at={clear} />
              <Terminal.Click at={clear} />
              <Terminal.WaitForText text="[A] north Count" at={saved} />
              <Terminal.WaitForText text="Round 473" as="first" />
              <Terminal.Click at={first} />
              <Terminal.WaitForText text="Six blue cartons are ready." />
              <Terminal.Screenshot name="observed" />
            </XMD.Repl>
          </Terminal>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="North returns under 473 at the saved position and its recorded Output opens alongside the unfiltered feed.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/observed\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <Let as="left" value={screen.split("\n").map(line => line.split("│")[0])} />
    <AssertStringIncludes actual={screen} expected="north Count" />
    <AssertStringIncludes actual={screen} expected="Six blue cartons are ready." />
    <AssertFalse expr={left.some(line => line.includes("Clear") || line.includes("route review")) || screen.includes("All sessions")} />
  </Then>
</Scenario>

<Scenario title="Reveal the Round chosen in History">
  <Given description="The unfiltered Transcript follows Round 479, and Round 473 is above its window.">
    <Cwd as="checkout" />
  </Given>
  <When description="Click 473 in History, press Enter on the focused Round button and on 479, then at 160×36 and 120×30 reveal 473 again and return from Entry 479's admission through Live.">
    <Let as="captures">
      <XMD.Build checkout={checkout}>
        <TempDir>
          <Terminal columns={160} rows={36}>
            <XMD.Repl sidekick-agent={checkout+"/examples/repl-bench/fixtures/parcel-private.md"} expectExit={true} as="seed">
              <XMD.Repl.SidekickPrompt text="Keep the loading code private." />
              <Terminal.WaitForText text="Private loading code confirmed." />
              <Terminal.Key key="Ctrl+C" />
            </XMD.Repl>
            <Let as="home" value={seed.resume.home} />
            <Let as="location" value={seed.location} />

            ```sh exec
            deno run --allow-all --node-modules-dir=manual --cached-only --frozen --config "{checkout}/deno.json" "{checkout}/examples/repl-bench/fixtures/reopen-parcels.ts" "{home}" "{location}"
            ```

            <XMD.Repl resume={seed.resume} plugins={[checkout+"/examples/repl-bench/fixtures/parcel-provider.ts"]} waitTimeout="20s">
              <Terminal.WaitForText text="Ready for Round 480" />
              <Terminal.WaitForText text="[A] north Prepare the final" />
              <Terminal.WaitForText text="north Count" present={false} />
              <Terminal.WaitForText text="473 ✓" row={35} as="chip" />
              <Terminal.Click at={chip} />
              <Terminal.WaitForText text="Six blue cartons are ready." />
              <Terminal.WaitForText text="── Round 473" row={3} />
              <Terminal.WaitForText text="[A] north Count" />
              <Terminal.WaitForText text="[A] north Prepare the final" present={false} />
              <Terminal.WaitForText text=">Round 473" row={35} />
              <Terminal.Screenshot name="revealed-473" />
              <Terminal.Key key="Enter" />
              <Terminal.WaitForText text="> 473" row={35} />
              <Each in={["474","475","476","477","478","479"]} let="order">
                <Terminal.Key key="ArrowRight" />
                <Terminal.WaitForText text={"> " + order} row={35} />
              </Each>
              <Terminal.Key key="Enter" />
              <Terminal.WaitForText text="Dispatch receipt signed." />
              <Terminal.WaitForText text="[A] north Prepare the final" />
              <Terminal.WaitForText text=">Round 479" row={35} />
              <Terminal.Screenshot name="observed" />
              <Terminal.Key key="Enter" />
              <Terminal.WaitForText text="> 479" row={35} />
              <Each in={[{cols:160, rows:36},{cols:120,rows:30}]} let="size">
                <Terminal.Resize columns={size.cols} rows={size.rows} />
                <Terminal.WaitForText text="473 ✓" row={size.rows-1} as="older" />
                <Terminal.Click at={older} />
                <Terminal.WaitForText text="── Round 473" row={3} />
                <Terminal.WaitForText text=">Round 473" row={size.rows-1} />
                <Terminal.Screenshot name={"reveal-"+size.cols} />
                <Terminal.Key key="Enter" />
                <Repl.Focus.History />
                <Terminal.WaitForText text=">History" row={size.rows-1} />
                <Terminal.Key key="Enter" />
                <Terminal.WaitForText text="Positions" row={size.rows-1} as="positions" />
                <Terminal.Click at={positions} />
                <Terminal.WaitForText text="Entry 479 admitted" as="checkpoint" />
                <Terminal.Click at={checkpoint} />
                <Terminal.WaitForText text="[live]" row={size.rows-1} />
                <Terminal.Key key="Escape" />
                <Terminal.WaitForText text="[close]" present={false} />
                <Terminal.WaitForText text="[live]" row={size.rows-1} as="live" />
                <Terminal.WaitForText text="north Prepare the final" present={false} />
                <Terminal.Click at={live} />
                <Terminal.WaitForText text="[live]" present={false} />
                <Terminal.WaitForText text=">History" row={size.rows-1} />
                <Terminal.WaitForText text="── Round 479" />
                <Terminal.Screenshot name={"live-"+size.cols} />
              </Each>
            </XMD.Repl>
          </Terminal>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="Round 479 is back in view at the bottom of the Transcript after Live, with focus on History.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/observed\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <Let as="left" value={screen.split("\n").map(line => line.split("│")[0]).join("\n")} />
    <AssertStringIncludes actual={left} expected="── Round 479" />
    <AssertFalse expr={left.includes("north Count")} />
  </Then>
</Scenario>

<Scenario title="Keep journal ownership when the selected Round changes">
  <Given description="The two depots have independent histories and the Sidekick holds a private exchange.">
    <Cwd as="checkout" />
  </Given>
  <When description="Read Round 473, then activate the Round 479 divider, return to Transcript at its latest Round and read back to the first.">
    <Let as="captures">
      <XMD.Build checkout={checkout}>
        <TempDir>
          <Terminal columns={160} rows={36}>
            <XMD.Repl sidekick-agent={checkout+"/examples/repl-bench/fixtures/parcel-private.md"} expectExit={true} as="seed">
              <XMD.Repl.SidekickPrompt text="Keep the loading code private." />
              <Terminal.WaitForText text="Private loading code confirmed." />
              <Terminal.Key key="Ctrl+C" />
            </XMD.Repl>
            <Let as="home" value={seed.resume.home} />
            <Let as="location" value={seed.location} />

            ```sh exec
            deno run --allow-all --node-modules-dir=manual --cached-only --frozen --config "{checkout}/deno.json" "{checkout}/examples/repl-bench/fixtures/reopen-parcels.ts" "{home}" "{location}"
            ```

            <XMD.Repl resume={seed.resume} plugins={[checkout+"/examples/repl-bench/fixtures/parcel-provider.ts"]} waitTimeout="20s">
              <Terminal.WaitForText text="Ready for Round 480" />
              <Terminal.WaitForText text="Sessions" row={1} as="sessions" />
              <Terminal.Click at={sessions} />
              <Terminal.WaitForText text="Claude · label proof" />
              <Terminal.WaitForText text="Round 475" as="group" />
              <Terminal.WaitForText text="Round 473" as="first" />
              <Terminal.Click at={first} />
              <Terminal.WaitForText text="Six blue cartons are ready." />
              <Terminal.WaitForText text="── Round 479" as="last" />
              <Terminal.Click at={last} />
              <Terminal.WaitForText text="Dispatch receipt signed." />
              <Terminal.WaitForText text="Transcript" row={1} as="feed" />
              <Terminal.Click at={feed} />
              <Terminal.WaitForText text="[A] north Prepare the final" />
              <Terminal.WaitForText text="── Round 479" as="latest" />
              <Terminal.Scroll at={latest} delta={-200} />
              <Terminal.WaitForText text="[A] north Count" />
              <Terminal.Screenshot name="observed" />
            </XMD.Repl>
          </Terminal>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="The selected reader shows Dispatch receipt while north remains below its own first divider and the private reply stays in Sidekick.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/observed\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <Let as="rows" value={screen.split("\n").map(line => line.split("│"))} />
    <Let as="first" value={rows.findIndex(row => row[0].includes("Round 473"))} />
    <AssertStringIncludes actual={rows[first+1][0]} expected="[A] north Count" />
    <AssertStringIncludes actual={rows.map(r=>r[1]).join("\n")} expected="Dispatch receipt signed." />
    <AssertFalse expr={rows.some(r=>r[0].includes("Private loading code"))} />
    <AssertStringIncludes actual={screen} expected="Private loading code confirmed." />
  </Then>
</Scenario>

<Scenario title="Inspect an event by origin">
  <Given description="The north and south reviewers share an authored name.">
    <Cwd as="checkout" />
  </Given>
  <When description="Select north by pointer and open its wrapped recorded reply.">
    <Let as="captures">
      <XMD.Build checkout={checkout}>
        <TempDir>
          <Terminal columns={160} rows={36}>
            <XMD.Repl sidekick-agent={checkout+"/examples/repl-bench/fixtures/parcel-private.md"} expectExit={true} as="seed">
              <XMD.Repl.SidekickPrompt text="Keep the loading code private." />
              <Terminal.WaitForText text="Private loading code confirmed." />
              <Terminal.Key key="Ctrl+C" />
            </XMD.Repl>
            <Let as="home" value={seed.resume.home} />
            <Let as="location" value={seed.location} />

            ```sh exec
            deno run --allow-all --node-modules-dir=manual --cached-only --frozen --config "{checkout}/deno.json" "{checkout}/examples/repl-bench/fixtures/reopen-parcels.ts" "{home}" "{location}"
            ```

            <XMD.Repl resume={seed.resume} plugins={[checkout+"/examples/repl-bench/fixtures/parcel-provider.ts"]} waitTimeout="20s">
              <Terminal.WaitForText text="Ready for Round 480" />
              <Terminal.WaitForText text="Sessions" row={1} as="sessions" />
              <Terminal.Click at={sessions} />
              <Terminal.WaitForText text="Claude · label proof" />
              <Terminal.WaitForText text="Round 475" as="group" />
              <Terminal.WaitForText text="Codex · route review" row={group.row+1} as="participant" />
              <Terminal.Click at={participant} />
              <Terminal.WaitForText text="Clear" as="clear" />
              <Terminal.WaitForText text="Codex · route review" row={clear.row} />
              <Terminal.WaitForText text="── Round 479" as="latest" />
              <Terminal.Scroll at={latest} delta={-48} />
              <Terminal.WaitForText text="[A] north Count" as="prompt" />
              <Terminal.WaitForText text="north reported" row={prompt.row+1} as="reply" />
              <Terminal.Click at={reply} />
              <Terminal.WaitForText text="Originating Round  Round 473" />
              <Terminal.WaitForText text="Session identity" />
              <Terminal.Screenshot name="observed" />
            </XMD.Repl>
          </Terminal>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="The center identifies the recorded north message and its exact provider identity in Round 473.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/observed\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <Let as="middle" value={screen.split("\n").map(line => line.slice(36,90).trim()).join("")} />
    <AssertStringIncludes actual={middle} expected="Round 473" />
    <AssertStringIncludes actual={middle} expected="north reported on north" />
    <AssertStringIncludes actual={middle} expected="xmd:v1:dc365e79d41cfae1:744692f41769e108:ea53b339e7cfbcf3" />
  </Then>
</Scenario>

<Scenario title="Return to the exact narrow message">
  <Given description="North is selected in the wide Sessions list.">
    <Cwd as="checkout" />
  </Given>
  <When description="Open the compact Transcript, inspect a north reply, activate Back and reopen it with Enter.">
    <Let as="captures">
      <XMD.Build checkout={checkout}>
        <TempDir>
          <Terminal columns={160} rows={36}>
            <XMD.Repl sidekick-agent={checkout+"/examples/repl-bench/fixtures/parcel-private.md"} expectExit={true} as="seed">
              <XMD.Repl.SidekickPrompt text="Keep the loading code private." />
              <Terminal.WaitForText text="Private loading code confirmed." />
              <Terminal.Key key="Ctrl+C" />
            </XMD.Repl>
            <Let as="home" value={seed.resume.home} />
            <Let as="location" value={seed.location} />

            ```sh exec
            deno run --allow-all --node-modules-dir=manual --cached-only --frozen --config "{checkout}/deno.json" "{checkout}/examples/repl-bench/fixtures/reopen-parcels.ts" "{home}" "{location}"
            ```

            <XMD.Repl resume={seed.resume} plugins={[checkout+"/examples/repl-bench/fixtures/parcel-provider.ts"]} waitTimeout="20s">
              <Terminal.WaitForText text="Ready for Round 480" />
              <Terminal.WaitForText text="Sessions" row={1} as="sessions" />
              <Terminal.Click at={sessions} />
              <Terminal.WaitForText text="Claude · label proof" />
              <Terminal.WaitForText text="Round 475" as="group" />
              <Terminal.WaitForText text="Codex · route review" row={group.row+1} as="participant" />
              <Terminal.Click at={participant} />
              <Terminal.WaitForText text="Clear" as="clear" />
              <Terminal.WaitForText text="Codex · route review" row={clear.row} />
              <Terminal.Resize columns={72} rows={20} />
              <Terminal.WaitForText text="Sessions" row={1} as="surface" />
              <Terminal.Click at={surface} />
              <Terminal.WaitForText text="Clear" as="narrowClear" />
              <Terminal.WaitForText text="Codex · route review" row={narrowClear.row} />
              <Terminal.WaitForText text="── Round 479" as="latest" />
              <Terminal.Scroll at={latest} delta={-48} />
              <Terminal.WaitForText text="north reported on north Count" as="reply" />
              <Terminal.Click at={reply} />
              <Terminal.WaitForText text="Originating Round  Round 473" />
              <Terminal.WaitForText text="Back" as="back" />
              <Terminal.Click at={back} />
              <Terminal.WaitForText text="Codex · route review" row={narrowClear.row} />
              <Terminal.WaitForText text="north reported" at={reply} />
              <Terminal.Key key="Enter" />
              <Terminal.WaitForText text="Originating Round  Round 473" />
              <Terminal.Screenshot name="observed" />
            </XMD.Repl>
          </Terminal>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="The keyboard reopens the same north reply in Round 473.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/observed\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <AssertStringIncludes actual={screen} expected="Round 473" />
    <AssertStringIncludes actual={screen} expected="north reported on north" />
    <AssertStringIncludes actual={screen} expected="Originating Round  Round 473" />
  </Then>
</Scenario>

<Scenario title="Read messages and their associated observations">
  <Given description="The parcel document generates agent prompts, multiline replies and two exceptional outcomes.">
    <Cwd as="checkout" />
  </Given>
  <When description="Read back from the latest Round to the adjacent prompt and reply blocks, then inspect the failed and interrupted participant feeds.">
    <Let as="captures">
      <XMD.Build checkout={checkout}>
        <TempDir>
          <Terminal columns={160} rows={36}>
            <XMD.Repl sidekick-agent={checkout+"/examples/repl-bench/fixtures/parcel-private.md"} expectExit={true} as="seed">
              <XMD.Repl.SidekickPrompt text="Keep the loading code private." />
              <Terminal.WaitForText text="Private loading code confirmed." />
              <Terminal.Key key="Ctrl+C" />
            </XMD.Repl>
            <Let as="home" value={seed.resume.home} />
            <Let as="location" value={seed.location} />

            ```sh exec
            deno run --allow-all --node-modules-dir=manual --cached-only --frozen --config "{checkout}/deno.json" "{checkout}/examples/repl-bench/fixtures/reopen-parcels.ts" "{home}" "{location}"
            ```

            <XMD.Repl resume={seed.resume} plugins={[checkout+"/examples/repl-bench/fixtures/parcel-provider.ts"]} waitTimeout="20s">
              <Terminal.WaitForText text="Ready for Round 480" />
              <Terminal.WaitForText text="[A] north Prepare the final" />
              <Terminal.WaitForText text="── Round 479" as="latest" />
              <Terminal.Scroll at={latest} delta={-200} />
              <Terminal.WaitForText text="[A] north Count" as="prompt" />
              <Terminal.WaitForText text="north reported on north" row={prompt.row+1} as="reply" />
              <Terminal.WaitForText text="…" row={reply.row} />
              <Terminal.WaitForText text="[A] proof Count" row={reply.row+2} />
              <Terminal.Region name="transcript">
                <Terminal.WaitForText text="The dispatch label matches" present={false} />
              </Terminal.Region>
              <Terminal.Screenshot name="message-spacing" as="spacing" />
              <Terminal.WaitForText text="Sessions" row={1} as="sessions" />
              <Terminal.Click at={sessions} />
              <Terminal.WaitForText text="Claude · label proof" />
              <Terminal.WaitForText text="── Round 477" as="failed" />
              <Terminal.WaitForText text="Claude · label proof" row={failed.row+2} as="proof" />
              <Terminal.Click at={proof} />
              <Terminal.WaitForText text="Clear" as="clear" />
              <Terminal.WaitForText text="Claude · label proof" row={clear.row} />
              <Terminal.WaitForText text="── Round 479" as="proofLatest" />
              <Terminal.Scroll at={proofLatest} delta={36} />
              <Terminal.WaitForText text="× Barcode reader unavailab" />
              <Terminal.Click at={sessions} />
              <Terminal.WaitForText text="Codex · Unnamed session" />
              <Terminal.WaitForText text="── Round 478" as="stopped" />
              <Terminal.WaitForText text="Claude · copy edit" row={stopped.row+2} as="copy" />
              <Terminal.Click at={copy} />
              <Terminal.WaitForText text="Claude · copy edit" row={clear.row} />
              <Terminal.WaitForText text="── Round 479" as="copyLatest" />
              <Terminal.Scroll at={copyLatest} delta={36} />
              <Terminal.WaitForText text="agent prompt cancelled" />
              <Terminal.WaitForText text="Interrupted" />
              <Terminal.Screenshot name="observed" />
            </XMD.Repl>
          </Terminal>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="The interruption remains adjacent to its diagnostic, with no routine stop reason or session heading in the feed.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/observed\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <Let as="left" value={screen.split("\n").map(line => line.split("│")[0].trim())} />
    <Let as="diagnostic" value={left.findIndex(line => line.includes("agent prompt cancelled"))} />
    <AssertEquals actual={left[diagnostic+1]} expected="Interrupted" />
    <AssertFalse expr={left.some(line => line.includes("end_turn") || (line.includes("Claude · copy edit") && !line.endsWith("Clear")) || line.includes("xmd:v1:"))} />
  </Then>
</Scenario>
