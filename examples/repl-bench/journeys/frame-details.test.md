<Cwd as="checkout" />
<Let as="fixtures" value={checkout + "/examples/repl-bench/fixtures"} />

<Each in={[[160,36],[120,30],[72,20]]} let="size">
  <Test name={"#1817 XMD REPL opens the session details and gives focus back at " + size.join("x")} timeout="90s">
    <TempDir>
      <XMD.Repl columns={size[0]} rows={size[1]} expectExit={true} as="closed">
        {/* One left column, and History on the last row */}
        <Repl.Focus.Transcript />
        <Terminal.WaitForText text="XMD REPL" row={0} endOfLine={true} as="button" />
        <Terminal.WaitForText text="Sessions" row={size[0] === 72 ? 2 : 1} as="tab" />
        <Terminal.WaitForText text="☐ Show token usage" row={size[1] - 2} as="usage" />
        <AssertEquals actual={[tab.column, usage.column]} expected={[button.column, button.column]} />
        <Terminal.WaitForText text="Session " present={false} />
        <Terminal.WaitForText text="HEAD · EMPTY" row={size[1] - 1} />
        <Terminal.WaitForText text="Ready for" present={false} />
        <Terminal.WaitForText text="exit" present={false} />

        {/* The usage control keeps its place */}
        <Terminal.Click at={usage} />
        <Terminal.WaitForText text="☑ Show token usage" at={usage} />
        <Terminal.WaitForText text="No retained turns" />
        <Terminal.Click at={usage} />
        <Terminal.WaitForText text="☐ Show token usage" at={usage} />
        <Terminal.WaitForText text="No retained turns" present={false} />

        {/* By pointer, over a Message being typed */}
        <Repl.Focus.Message />
        <Terminal.Type text="kept message" />
        <Terminal.Region name="sidekick-composer" focused={true}>
          <Terminal.WaitForText text="kept message" as="message" />
        </Terminal.Region>
        <Terminal.Click at={button} />
        <Terminal.WaitForText text="Exit REPL" focused={true} as="exit" />
        <Terminal.WaitForText text="Session ID · " as="identity" />
        <Terminal.WaitForText text="┌" row={1} as="panel" />
        <AssertEquals actual={panel.column} expected={button.column - 1} msg="The panel starts at the button's own first cell" />
        <AssertEquals actual={[identity.row, exit.row]} expected={[2, 3]} />
        <AssertEquals actual={exit.column} expected={identity.column} />
        <Terminal.WaitForText text="kept message" at={message} />
        <Terminal.WaitForText text="HEAD · EMPTY" row={size[1] - 1} />
        <Terminal.Screenshot name={"details-" + size.join("x")} />
        <Terminal.Key key="Escape" />
        <Terminal.WaitForText text="Exit REPL" present={false} />
        <Terminal.Region name="sidekick-composer" focused={true}>
          <Terminal.WaitForText text="kept message" at={message} />
        </Terminal.Region>
        <Terminal.Click at={button} />
        <Terminal.WaitForText text="Exit REPL" focused={true} />
        <Terminal.Click at={button} />
        <Terminal.WaitForText text="Exit REPL" present={false} />
        <Terminal.Region name="sidekick-composer" focused={true}>
          <Terminal.WaitForText text="kept message" at={message} />
        </Terminal.Region>
        <Terminal.Type text="!" />
        <Terminal.Region name="sidekick-composer" focused={true}>
          <Terminal.WaitForText text="kept message!" at={message} />
        </Terminal.Region>

        {/* By keyboard, from the History row */}
        <Repl.Focus.History />
        <Terminal.WaitForText text="History" focused={true} row={size[1] - 1} />
        <Terminal.Key key="Tab" />
        <Terminal.WaitForText text="XMD REPL" focused={true} at={button} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Exit REPL" focused={true} at={exit} />
        <Terminal.Key key="Escape" />
        <Terminal.WaitForText text="Exit REPL" present={false} />
        <Terminal.WaitForText text="XMD REPL" focused={true} at={button} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Exit REPL" focused={true} at={exit} />
        <Terminal.Key key="Enter" />
      </XMD.Repl>
      <AssertEquals actual={closed.exitCode} expected={0} />
      <XMD.Repl columns={160} rows={36} resume={closed.resume}>
        <Terminal.Region name="sidekick-composer">
          <Terminal.WaitForText text="kept message!" />
        </Terminal.Region>
        <Terminal.WaitForText text="XMD REPL" row={0} as="button" />
        <Terminal.Click at={button} />
        <Terminal.WaitForText text={"Session ID · " + closed.location.split("/")[3].split("?")[0]} />
      </XMD.Repl>
    </TempDir>
  </Test>
</Each>

<Each in={[["pointer",72,20],["keyboard",120,30],["pointer",160,36],["keyboard",160,36]]} let="leaving">
  <Test name={"#1817 the details leave during a tool call by " + leaving[0] + " at " + leaving[1] + "x" + leaving[2]} timeout="90s">
    <TempDir>
      <XMD.Repl columns={leaving[1]} rows={leaving[2]} plugins={[fixtures + "/running-round.ts"]} scenario={fixtures + "/running-round.md"} expectExit={true} as="closed">
        <Repl.Focus.Message />
        <Terminal.Type text="Review checkout." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="[R] Round 1 · ● running" count={1} timeout="15s" />
        <File path="start">release</File>
        <Terminal.WaitForText text="Waiting for agent update" timeout="15s" />
        <File path="stream">release</File>
        <Terminal.WaitForText text="claude · coder · streaming" />
        <File path="tool">release</File>
        <Terminal.WaitForText text="Reading cart.md." />
        <Terminal.WaitForText text="1 Live ●" row={leaving[2] - 1} />
        <Terminal.WaitForText text="XMD REPL" row={0} endOfLine={true} />
        <Terminal.Screenshot name={"running-header-" + leaving.slice(1).join("x")} />
        <Terminal.Type text="kept message" />
        <Terminal.Region name="sidekick-composer" focused={true}>
          <Terminal.WaitForText text="kept message" />
        </Terminal.Region>
        <If condition={leaving[0] === "pointer"}>
          <Terminal.WaitForText text="XMD REPL" row={0} as="button" />
          <Terminal.Click at={button} />
          <Terminal.WaitForText text="Exit REPL" focused={true} as="exit" />
          <Terminal.Screenshot name={"details-running-" + leaving.slice(1).join("x")} />
          <Terminal.Click at={exit} />
          <Else>
            <Repl.Focus.History />
            <Terminal.WaitForText text="History" focused={true} row={leaving[2] - 1} />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text="XMD REPL" focused={true} row={0} />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="Exit REPL" focused={true} />
            <Terminal.Key key="Enter" />
          </Else>
        </If>
      </XMD.Repl>
      <AssertEquals actual={closed.exitCode} expected={0} />
      <AssertStringIncludes actual={closed.location} expected="xmd://repl/" />
      <XMD.Repl columns={160} rows={36} resume={closed.resume}>
        <Terminal.WaitForText text="1 Live" row={35} />
        <Terminal.WaitForText text="1 Live ✓" present={false} />
        <Terminal.WaitForText text="Checkout review complete." present={false} />
        <Terminal.Region name="sidekick-composer">
          <Terminal.WaitForText text="kept message" />
        </Terminal.Region>
      </XMD.Repl>
    </TempDir>
  </Test>
</Each>

<Each in={[["pointer",72,20],["keyboard",120,30],["keyboard",160,36]]} let="leaving">
  <Test name={"#1817 the details leave an open question unanswered by " + leaving[0] + " at " + leaving[1] + "x" + leaving[2]} timeout="90s">
    <TempDir>
      <XMD.Repl columns={leaving[1]} rows={leaving[2]} expectExit={true} as="closed">
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text={'<Elicit schema={{type:"object",properties:{decision:{type:"string",enum:["continue"]}},required:["decision"],additionalProperties:false}} as="answer">Count the parcels again?</Elicit>'} />
        <Terminal.WaitForText text="Submit" as="submit" />
        <Terminal.Click at={submit} />
        <Terminal.WaitForText text="[answer]" as="answer" />
        <Terminal.Click at={answer} />
        <Terminal.WaitForText text="Count the parcels again?" />
        <Terminal.WaitForText text="=" focused={true} />

        {/* Escape closes the details and leaves the question open under them */}
        <Terminal.WaitForText text="XMD REPL" row={0} as="button" />
        <Terminal.Click at={button} />
        <Terminal.WaitForText text="Exit REPL" focused={true} />
        <Terminal.Screenshot name={"details-question-" + leaving.slice(1).join("x")} />
        <Terminal.Key key="Escape" />
        <Terminal.WaitForText text="Exit REPL" present={false} />
        <Terminal.WaitForText text="=" focused={true} />

        <If condition={leaving[0] === "pointer"}>
          <Terminal.Click at={button} />
          <Terminal.WaitForText text="Exit REPL" as="exit" />
          <Terminal.Click at={exit} />
          <Else>
            <Loop max={6}>
              <Try>
                <Terminal.WaitForText text="XMD REPL" focused={true} row={0} timeout="400ms" />
                <Break />
                <Catch></Catch>
              </Try>
              <Terminal.Key key="Tab" />
            </Loop>
            <Terminal.WaitForText text="XMD REPL" focused={true} row={0} />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="Exit REPL" focused={true} />
            <Terminal.Key key="Enter" />
          </Else>
        </If>
      </XMD.Repl>
      <AssertEquals actual={closed.exitCode} expected={0} />
      <XMD.Repl columns={160} rows={36} resume={closed.resume}>
        <Terminal.WaitForText text="[answer]" as="answer" />
        <Terminal.Click at={answer} />
        <Terminal.WaitForText text="( ) continue" />
      </XMD.Repl>
    </TempDir>
  </Test>
</Each>

<Test name="#1817 the details leave a permission request undecided" timeout="90s">
  <XMD.Repl columns={120} rows={30} entryPermissionFixture={true} expectExit={true} as="closed">
    <Repl.Focus.Draft />
    <Terminal.Key key="Enter" />
    <Terminal.Type text={'<AgentProvider name="wheel-permission-fixture" defaultAgent="fixture"><Session name="permission"><Prompt text="many choices" /></Session></AgentProvider>'} />
    <Terminal.WaitForText text="Submit" as="submit" />
    <Terminal.Click at={submit} />
    <Terminal.WaitForText text="Choice 00" />
    <Terminal.WaitForText text="XMD REPL" row={0} as="button" />
    <Terminal.Click at={button} />
    <Terminal.WaitForText text="Exit REPL" focused={true} />
    <Terminal.Screenshot name="details-permission-120x30" />
    <Terminal.Key key="Escape" />
    <Terminal.WaitForText text="Exit REPL" present={false} />
    <Terminal.WaitForText text="Choice 00" />
    <Terminal.Click at={button} />
    <Terminal.WaitForText text="Exit REPL" as="exit" />
    <Terminal.Click at={exit} />
  </XMD.Repl>
  <AssertEquals actual={closed.exitCode} expected={0} />
  <XMD.Repl columns={120} rows={30} resume={closed.resume}>
    <Terminal.WaitForText text="1 Live" row={29} />
    <Terminal.WaitForText text="1 Live ✓" present={false} />
    <Terminal.WaitForText text="decided by you" present={false} />
  </XMD.Repl>
</Test>

<Test name="#1817 Escape closes the details before the drawer under them" timeout="45s">
  <XMD.Repl columns={160} rows={36}>
    <Terminal.WaitForText text="codex" as="configure" />
    <Terminal.Click at={configure} />
    <Terminal.WaitForText text="[refresh]" />
    <Terminal.WaitForText text="XMD REPL" row={0} as="button" />
    <Terminal.Click at={button} />
    <Terminal.WaitForText text="Exit REPL" focused={true} />
    <Terminal.WaitForText text="[refresh]" />
    <Terminal.Key key="Escape" />
    <Terminal.WaitForText text="Exit REPL" present={false} />
    <Terminal.WaitForText text="[refresh]" />
    <Terminal.Key key="Escape" />
    <Terminal.WaitForText text="[refresh]" present={false} />
  </XMD.Repl>
</Test>

<Each in={[["event","keyboard",160,36],["event","pointer",120,30],["event","keyboard",72,20],["saved turn","pointer",160,36]]} let="over">
  <Test name={"#1817 the details open over an inspected " + over[0] + " and leave by " + over[1] + " at " + over[2] + "x" + over[3]} timeout="60s">
    <XMD.Repl columns={over[2]} rows={over[3]} plugins={[fixtures + "/parcel-sessions.ts"]} scenario={fixtures + "/repl-sidekick-transcript.md"} expectExit={true} as="closed">
      <If condition={over[0] === "event"}>
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text={'<AgentProvider name="parcel-sessions-provider" defaultAgent="codex"><Session name="route review"><Prompt text="Count parcels." /></Session></AgentProvider>'} />
        <Terminal.WaitForText text="Submit" as="submit" />
        <Terminal.Click at={submit} />
        <Terminal.WaitForText text="1 Live ✓" row={over[3] - 1} />
        <Repl.Focus.Transcript />
        <Terminal.WaitForText text="Transcript" as="tab" />
        <Terminal.Click at={tab} />
        <Terminal.WaitForText text="[A] Count parcels." as="inspected" />
        <Else>
          <Terminal.WaitForText text="[S] Scripted Sidekick ready." as="inspected" />
        </Else>
      </If>
      <Let as="reading" value={over[0] === "event" ? "Originating Round  Round 1" : "SAVED TURNS"} />
      <Let as="way" value={over[0] === "event" ? "‹ Back" : "[close]"} />
      <Terminal.Click at={inspected} />
      <Terminal.WaitForText text={reading} as="shown" />
      <Terminal.WaitForText text={way} as="back" />
      <Loop max={6}>
        <Try>
          <Terminal.WaitForText text={way} focused={true} at={back} timeout="400ms" />
          <Break />
          <Catch></Catch>
        </Try>
        <Terminal.Key key="Tab" />
      </Loop>
      <Terminal.WaitForText text={way} focused={true} at={back} />
      <Terminal.Screenshot name={"inspection-" + over.slice(2).join("x")} />

      {/* Escape closes the details and leaves the inspection, with its focus, under them */}
      <Terminal.WaitForText text="XMD REPL" row={0} as="button" />
      <Terminal.Click at={button} />
      <Terminal.WaitForText text="Exit REPL" focused={true} />
      <Terminal.Screenshot name={"details-inspection-" + over.slice(2).join("x")} />
      <Terminal.Key key="Escape" />
      <Terminal.WaitForText text="Exit REPL" present={false} />
      <Terminal.WaitForText text={reading} at={shown} />
      <Terminal.WaitForText text={way} focused={true} at={back} />

      {/* The next Escape is the inspection's own */}
      <Terminal.Key key="Escape" />
      <Terminal.WaitForText text={reading} present={false} />
      <Terminal.Click at={inspected} />
      <Terminal.WaitForText text={reading} at={shown} />

      <Terminal.Click at={button} />
      <Terminal.WaitForText text="Exit REPL" focused={true} as="exit" />
      <If condition={over[1] === "pointer"}>
        <Terminal.Click at={exit} />
        <Else>
          <Terminal.Key key="Enter" />
        </Else>
      </If>
    </XMD.Repl>
    <AssertEquals actual={closed.exitCode} expected={0} />
  </Test>
</Each>

<Test name="#1817 the Sidekick view names the selected Round once, in History" timeout="60s">
  <XMD.Repl columns={72} rows={20}>
    <Repl.Focus.Draft />
    <Terminal.Key key="Enter" />
    <Terminal.Type text="Parcels counted." />
    <Terminal.WaitForText text="Submit" as="submit" />
    <Terminal.Click at={submit} />
    <Terminal.WaitForText text="1 Live ✓" row={19} />
    <Repl.Focus.Message />
    <Terminal.WaitForText text="* Sidekick" row={1} />
    <Terminal.WaitForText text="Round 1" row={19} />
    <Terminal.WaitForText text="1 Live ✓" row={19} />
    <Terminal.WaitForText text="Round 1 · ✓ completed" present={false} />
    <Terminal.Screenshot name="sidekick-history-72x20" />
  </XMD.Repl>
</Test>
