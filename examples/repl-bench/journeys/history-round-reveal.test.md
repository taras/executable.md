<Cwd as="checkout" />

<Test name="History and Live reveal the chosen Round's group in the visible Sessions or Transcript tab" timeout="600s">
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

          <Let as="gates" value={JSON.stringify([{ provider: "north", prompt: "Load bay 6.", release: "release-bay-6" }, { provider: "north", prompt: "Load bay 24.", release: "release-bay-24" }])} />
          <File path="parcel-gates.json">{gates}</File>

          <XMD.Repl resume={seed.resume} plugins={[checkout+"/examples/repl-bench/fixtures/parcel-provider.ts"]} waitTimeout="20s">
            {/* The Transcript follows Round 479: Round 476 is cut off at the top, 477 to 479 are whole */}
            <Terminal.WaitForText text="479 Live ✓" />
            <Terminal.WaitForText text="XMD REPL" row={0} endOfLine={true} />
            <Terminal.WaitForText text="[A] copy Read the dock roster." row={3} />
            <Terminal.WaitForText text="── Round 478 · ■ interrupted" row={17} />
            <Terminal.WaitForText text="── Round 479" row={26} />
            <Terminal.Screenshot name="transcript-following" />

            {/* Transcript, already visible, by pointer: nothing moves, focus stays on History */}
            <Terminal.WaitForText text="478 -" row={35} as="chip478" />
            <Terminal.Click at={chip478} />
            <Terminal.WaitForText text="Round 478" focused={true} row={35} />
            <Terminal.WaitForText text="── Round 478 · ■ interrupted" row={17} />
            <Terminal.WaitForText text="[A] copy Read the dock roster." row={3} />
            <Terminal.Screenshot name="transcript-visible" />

            {/* Transcript, no group for the Round: nothing moves */}
            <Terminal.WaitForText text="472 ✓" row={35} as="chip472" />
            <Terminal.Click at={chip472} />
            <Terminal.WaitForText text="Round 472" focused={true} row={35} />
            <Terminal.WaitForText text="── Round 478 · ■ interrupted" row={17} />
            <Terminal.WaitForText text="[A] copy Read the dock roster." row={3} />
            <Terminal.Screenshot name="transcript-absent" />

            {/* Transcript, cut off at the top, by pointer: its divider comes down to the first row */}
            <Terminal.WaitForText text="476 ✓" row={35} as="chip476" />
            <Terminal.Click at={chip476} />
            <Terminal.WaitForText text="Round 476" focused={true} row={35} />
            <Terminal.WaitForText text="── Round 476" row={3} />
            <Terminal.WaitForText text="── Round 479" row={30} />
            <Terminal.Screenshot name="transcript-top-edge" />

            {/* Transcript, cut off at the bottom, by keyboard: only as far as the newest rows */}
            <Terminal.Key key="ArrowRight" />
            <Terminal.WaitForText text="476" focused={true} row={35} />
            {/* The next frame keeps the revealed rows */}
            <Terminal.WaitForText text="── Round 476" row={3} />
            <Each in={["477","478","479 Live"]} let="order">
              <Terminal.Key key="ArrowRight" />
              <Terminal.WaitForText text={order} focused={true} row={35} />
            </Each>
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="479 Live" focused={true} row={35} />
            <Terminal.WaitForText text="── Round 479" row={26} />
            <Terminal.WaitForText text="[A] copy Read the dock roster." row={3} />
            <Terminal.Screenshot name="transcript-bottom-edge" />

            {/* Round 480 is seven Sessions rows; Round 481 is taller than the pane in both tabs */}
            <Let as="docks" value={["1","2","3","4","5","6"]} />
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.Type text={"<AgentProvider name=\"south\" defaultAgent=\"Codex\">" + docks.map((n) => "<Session name=\"dock "+n+"\"><Prompt text=\"Open dock "+n+".\" /></Session>").join("") + "</AgentProvider>"} />
            <Terminal.WaitForText text="Submit" as="submit480" />
            <Terminal.Click at={submit480} />
            <Terminal.WaitForText text="480 Live ✓" />
            <Terminal.WaitForText text="XMD REPL" row={0} endOfLine={true} />
            {/* Revealing Round 479 left the Transcript at its newest rows, so it still follows them */}
            <Terminal.WaitForText text="[A] Open dock 6." />
            <Let as="pallets" value={["1","2","3","4","5","6","7","8","9","10","11","12"]} />
            <Let as="crews" value={Array.from({length: 40}, (_, i) => String(i + 1))} />
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.Type text={"<AgentProvider name=\"north\" defaultAgent=\"Codex\"><Session name=\"route review\">" + pallets.map((n) => "<Prompt text=\"Stack pallet "+n+".\" />").join("") + "</Session>" + crews.map((n) => "<Session name=\"crew "+n+"\"><Prompt text=\"Load bay "+n+".\" /></Session>").join("") + "</AgentProvider>"} />
            <Terminal.WaitForText text="Submit" as="submit481" />
            <Terminal.Click at={submit481} />
            <Terminal.WaitForText text="[A] Load bay 5." />
            <File path="release-bay-6">release</File>
            <Terminal.WaitForText text="[A] Load bay 23." />
            <File path="release-bay-24">release</File>
            {/* Round 481 runs 52 sequential prompts before the oversized groups can be inspected. */}
            <Terminal.WaitForText text="481 Live ✓" timeout="60s" />
            <Terminal.WaitForText text="XMD REPL" row={0} endOfLine={true} timeout="60s" />
            <Terminal.WaitForText text="[A] Load bay 40." row={33} />

            {/* Transcript, taller than the pane, by pointer: its divider goes to the first row */}
            <Terminal.WaitForText text="481 Live ✓" row={35} as="chip481" />
            <Terminal.Click at={chip481} />
            <Terminal.WaitForText text="481 Live" focused={true} row={35} />
            <Terminal.WaitForText text="── Round 481" row={3} />
            <Terminal.WaitForText text="[A] Stack pallet 1." row={4} />
            <Terminal.Screenshot name="transcript-oversized" />
            {/* The next frame does not snap back to the newest rows */}
            <Terminal.Key key="ArrowLeft" />
            <Terminal.WaitForText text="480" focused={true} row={35} />
            <Terminal.WaitForText text="── Round 481" row={3} />
            <Terminal.WaitForText text="[A] Load bay 40." present={false} />

            {/* Transcript, no group, away from the newest rows: still nothing moves */}
            <Terminal.WaitForText text="472 ✓" row={35} as="chip472b" />
            <Terminal.Click at={chip472b} />
            <Terminal.WaitForText text="Round 472" focused={true} row={35} />
            <Terminal.WaitForText text="── Round 481" row={3} />
            <Terminal.Screenshot name="transcript-absent-held" />

            {/* Sessions: the Transcript's reveals left its own place alone */}
            <Terminal.WaitForText text="Sessions" row={1} as="sessionsTab" />
            <Terminal.Click at={sessionsTab} />
            <Terminal.WaitForText text="── Round 473" row={3} />
            <Terminal.WaitForText text="Codex · route review" row={4} />

            {/* Sessions, already visible, by pointer */}
            <Terminal.WaitForText text="477 ×" row={35} as="chip477" />
            <Terminal.Click at={chip477} />
            <Terminal.WaitForText text="Round 477" focused={true} row={35} />
            <Terminal.WaitForText text="── Round 473" row={3} />
            <Terminal.WaitForText text="── Round 477 · × failed" row={21} />
            <Terminal.WaitForText text="── Round 480" row={34} />
            <Terminal.Screenshot name="sessions-visible" />

            {/* Sessions, cut off at the bottom, by keyboard */}
            <Terminal.Key key="ArrowRight" />
            <Terminal.WaitForText text="477" focused={true} row={35} />
            <Each in={["478","479","480"]} let="order">
              <Terminal.Key key="ArrowRight" />
              <Terminal.WaitForText text={order} focused={true} row={35} />
            </Each>
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="Round 480" focused={true} row={35} />
            <Terminal.WaitForText text="── Round 480" row={28} />
            <Terminal.WaitForText text="Codex · dock 6" row={34} />
            <Terminal.WaitForText text="── Round 475" row={5} />
            <Terminal.Screenshot name="sessions-bottom-edge" />

            {/* Sessions, taller than the pane, by keyboard */}
            <Terminal.Key key="ArrowRight" />
            <Terminal.WaitForText text="480" focused={true} row={35} />
            <Terminal.Key key="ArrowRight" />
            <Terminal.WaitForText text="481 Live" focused={true} row={35} />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="481 Live" focused={true} row={35} />
            <Terminal.WaitForText text="── Round 481" row={3} />
            <Terminal.WaitForText text="Codex · route review" row={4} />
            <Terminal.Screenshot name="sessions-oversized" />
            <Terminal.Key key="ArrowLeft" />
            <Terminal.WaitForText text="480" focused={true} row={35} />
            <Terminal.WaitForText text="── Round 481" row={3} />

            {/* Sessions, cut off at the top, by pointer */}
            <Terminal.Region name="transcript">
              <Terminal.Scroll at={{column:8,row:10}} delta={-1} />
            </Terminal.Region>
            <Terminal.WaitForText text="── Round 481" row={6} />
            <Terminal.WaitForText text="Codex · dock 5" row={3} />
            <Terminal.WaitForText text="480 ✓" row={35} as="chip480" />
            <Terminal.Click at={chip480} />
            <Terminal.WaitForText text="Round 480" focused={true} row={35} />
            <Terminal.WaitForText text="── Round 480" row={3} />
            <Terminal.WaitForText text="── Round 481" row={11} />
            <Terminal.Screenshot name="sessions-top-edge" />

            {/* Sessions, no group: nothing moves */}
            <Terminal.WaitForText text="472 ✓" row={35} as="chip472s" />
            <Terminal.Click at={chip472s} />
            <Terminal.WaitForText text="Round 472" focused={true} row={35} />
            <Terminal.WaitForText text="── Round 480" row={3} />
            <Terminal.WaitForText text="── Round 481" row={11} />

            {/* Each tab kept its own place */}
            <Terminal.WaitForText text="Transcript" row={1} as="transcriptTab" />
            <Terminal.Click at={transcriptTab} />
            <Terminal.WaitForText text="── Round 481" row={3} />
            <Terminal.WaitForText text="[A] Stack pallet 1." row={4} />
            <Terminal.Click at={sessionsTab} />
            <Terminal.WaitForText text="── Round 480" row={3} />

            {/* Filter the Transcript to Round 481's route review: Rounds 476 and 480 keep only their dividers */}
            <Terminal.WaitForText text="Codex · route review" row={12} as="routeReview481" />
            <Terminal.Click at={routeReview481} />
            <Terminal.WaitForText text="Clear" row={2} />
            <Terminal.WaitForText text="Codex · route review" row={2} />
            <Terminal.WaitForText text="[A] Stack pallet 12." row={33} />
            <Terminal.Screenshot name="filtered-following" />

            {/* Filtered Transcript, a divider-only group, by pointer: its divider goes to the first row */}
            <Terminal.WaitForText text="480 ✓" row={35} as="chip480f" />
            <Terminal.Click at={chip480f} />
            <Terminal.WaitForText text="Round 480" focused={true} row={35} />
            <Terminal.WaitForText text="── Round 480" row={4} />
            <Terminal.WaitForText text="── Round 481" row={5} />
            <Terminal.WaitForText text="Clear" row={2} />
            <Terminal.Screenshot name="filtered-divider-only" />
            <Terminal.Key key="ArrowRight" />
            <Terminal.WaitForText text="480" focused={true} row={35} />
            <Terminal.WaitForText text="── Round 480" row={4} />
            <Terminal.WaitForText text="Clear" row={2} />

            {/* Filtered Transcript, a divider-only group, by keyboard */}
            <Each in={["479","478","477","476"]} let="order">
              <Terminal.Key key="ArrowLeft" />
              <Terminal.WaitForText text={order} focused={true} row={35} />
            </Each>
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="Round 476" focused={true} row={35} />
            <Terminal.WaitForText text="── Round 476" row={4} />
            <Terminal.WaitForText text="── Round 477 · × failed" row={5} />
            <Terminal.WaitForText text="Clear" row={2} />
            <Terminal.Screenshot name="filtered-divider-only-keyboard" />

            {/* Live by pointer: from Round 476's reading, return to the head */}
            <Terminal.WaitForText text="› Round 476" row={1} />
            <Terminal.WaitForText text="481 Live" row={35} as="liveControl" />
            <Terminal.Screenshot name="live-before" />
            <Terminal.Click at={liveControl} />
            {/* The latest Round's reading, its group revealed, the filter kept and focus on Live */}
            <Terminal.WaitForText text="481 Live" focused={true} row={35} />
            <Terminal.WaitForText text="› Round 481 · ✓ completed" row={1} />
            <Terminal.WaitForText text="481/481" row={1} />
            <Terminal.WaitForText text="── Round 481" row={4} />
            <Terminal.WaitForText text="[A] Stack pallet 1." row={5} />
            <Terminal.WaitForText text="Clear" row={2} />
            <Terminal.WaitForText text="Codex · route review" row={2} />
            <Terminal.Screenshot name="live-after" />
            {/* Later measured frames keep all of it */}
            <Terminal.Resize columns={160} rows={37} />
            <Terminal.WaitForText text="481 Live" focused={true} row={36} />
            <Terminal.WaitForText text="› Round 481 · ✓ completed" row={1} />
            <Terminal.WaitForText text="── Round 481" row={4} />
            <Terminal.WaitForText text="Clear" row={2} />
            <Terminal.Resize columns={160} rows={36} />
            <Terminal.WaitForText text="481 Live" focused={true} row={35} />
            <Terminal.WaitForText text="› Round 481 · ✓ completed" row={1} />
            <Terminal.WaitForText text="── Round 481" row={4} />
            <Terminal.WaitForText text="Clear" row={2} />
            <Terminal.Screenshot name="live-after-frames" />
            {/* Moving focus on leaves the reading where it is */}
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text="XMD REPL" focused={true} row={0} />
            <Terminal.WaitForText text="› Round 481 · ✓ completed" row={1} />

            {/* Live by keyboard, from Round 479's reading with the Transcript following its newest rows */}
            <Terminal.WaitForText text="479 ✓" row={35} as="chip479l" />
            <Terminal.Click at={chip479l} />
            <Terminal.WaitForText text="› Round 479 · ✓ completed" row={1} />
            <Terminal.Region name="transcript">
              <Terminal.Scroll at={{column:8,row:10}} delta={20} />
            </Terminal.Region>
            <Terminal.WaitForText text="[A] Stack pallet 12." row={33} />
            <Terminal.WaitForText text="Round 479" focused={true} row={35} />
            <Terminal.Key key="ArrowRight" />
            <Terminal.WaitForText text="479" focused={true} row={35} />
            <Each in={["480","481 Live"]} let="control">
              <Terminal.Key key="ArrowRight" />
              <Terminal.WaitForText text={control} focused={true} row={35} />
            </Each>
            <Terminal.WaitForText text="› Round 479" row={1} />
            <Terminal.WaitForText text="[A] Stack pallet 12." row={33} />
            <Terminal.Screenshot name="live-keyboard-before" />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="› Round 481 · ✓ completed" row={1} />
            <Terminal.WaitForText text="481 Live" focused={true} row={35} />
            <Terminal.WaitForText text="── Round 481" row={4} />
            <Terminal.WaitForText text="Clear" row={2} />
            <Terminal.Screenshot name="live-keyboard" />
            <Terminal.Resize columns={160} rows={37} />
            <Terminal.WaitForText text="481 Live" focused={true} row={36} />
            <Terminal.WaitForText text="── Round 481" row={4} />
            <Terminal.Resize columns={160} rows={36} />
            <Terminal.WaitForText text="481 Live" focused={true} row={35} />
            <Terminal.WaitForText text="── Round 481" row={4} />
            <Terminal.WaitForText text="› Round 481 · ✓ completed" row={1} />
            {/* Unfiltered, by keyboard, from Round 479's reading */}
            <Terminal.WaitForText text="Clear" row={2} as="clearFilter" />
            <Terminal.Click at={clearFilter} />
            <Terminal.WaitForText text="Clear" row={2} present={false} />
            <Terminal.WaitForText text="479 ✓" row={35} as="chip479u" />
            <Terminal.Click at={chip479u} />
            <Terminal.WaitForText text="Round 479" focused={true} row={35} />
            <Terminal.WaitForText text="› Round 479 · ✓ completed" row={1} />
            <Terminal.Key key="ArrowRight" />
            <Terminal.WaitForText text="479" focused={true} row={35} />
            <Each in={["480","481 Live"]} let="control">
              <Terminal.Key key="ArrowRight" />
              <Terminal.WaitForText text={control} focused={true} row={35} />
            </Each>
            <Terminal.Screenshot name="live-unfiltered-before" />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="› Round 481 · ✓ completed" row={1} />
            <Terminal.WaitForText text="481/481" row={1} />
            <Terminal.WaitForText text="481 Live" focused={true} row={35} />
            <Terminal.WaitForText text="── Round 481" row={3} />
            <Terminal.WaitForText text="[A] Stack pallet 1." row={4} />
            <Terminal.WaitForText text="Clear" present={false} />
            <Terminal.Screenshot name="live-unfiltered-after" />
            <Terminal.Resize columns={160} rows={37} />
            <Terminal.WaitForText text="481 Live" focused={true} row={36} />
            <Terminal.WaitForText text="── Round 481" row={3} />
            <Terminal.Resize columns={160} rows={36} />
            <Terminal.WaitForText text="481 Live" focused={true} row={35} />
            <Terminal.WaitForText text="── Round 481" row={3} />
            <Terminal.WaitForText text="› Round 481 · ✓ completed" row={1} />
          </XMD.Repl>
        </Terminal>
      </TempDir>
    </XMD.Build>
  </Let>
  <AssertStringIncludes actual={captures} expected="live-unfiltered-after.svg" />
</Test>
