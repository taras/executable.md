## Round result with a waiting message

<Let as="combinedRoundPeer" select="code">
  ~~~~~~xmd
  <WhenPrompt template="{?context}Initialize this Sidekick for an ACP attachment.{?rest}" />
  <Let as="ready" select="code">
  ```xmd
  <Output>Queue fixture ready.</Output>
  ```
  </Let>
  {ready}

  <WhenPrompt template={"{?context}The person says:\n\nStart the held checkout round."} />
  <Let as="submit" select="code">
  `````xmd
  <Let as="entry" select="code">
  ````xmd
  ```sh exec
  printf '%s\n' 'Queue gate held'
  while [ ! -f queue-release ]; do sleep 0.05; done
  printf '%s\n' 'Queue gate released'
  ```
  ````
  </Let>
  <REPL.EntryInput>{entry}</REPL.EntryInput>
  <REPL.Submit />
  `````
  </Let>
  {submit}

  <WhenPrompt template="{?text}" as="combined" />
  <If condition={combined.text.split("Entry entry-1 completed.").length !== 2 || !combined.text.endsWith("The person says:\n\nCheck the tax first.") || combined.text.split("Check the tax first.").length !== 2 || combined.text.includes("Send results later.")}>
    <Fail message={"Unexpected combined request: " + combined.text} />
  </If>
  <Loop max={900}>
    <Try>
      <File path="queue-answer.md" as="release" />
      <If condition={release.trim() === "release"}><Break /></If>
      <Catch>
        ```js eval
        yield* sleep(50);
        return "";
        ```
      </Catch>
    </Try>
  </Loop>
  <File path="queue-answer.md" as="released" />
  <Let as="answer" select="code">
  ```xmd
  <Output>Tax check first. The checkout Round finished.</Output>
  ```
  </Let>
  {answer}

  <WhenPrompt template="{?text}" as="client" />
  <If condition={!client.text.endsWith("Send results later.") || client.text.includes("Entry entry-1 completed.") || client.text.includes("Check the tax first.")}>
    <Fail message={"Unexpected client request: " + client.text} />
  </If>
  <Let as="done" select="code">
  ```xmd
  <Output>Client request received.</Output>
  ```
  </Let>
  {done}
  ~~~~~~
</Let>

<Test name="Follow associates a delivered waiting message with its Round result" timeout="120s">
  <Cwd as="checkout" />
  <TempDir>
    <File path="queue-follow.md">{combinedRoundPeer}</File>
    <Cwd as="scratch" />
    <XMD.Build checkout={checkout}>
      <XMD.Repl columns={160} rows={36} waitTimeout="15s" sidekick-agent={scratch + "/queue-follow.md"} expectExit={true} as="closed">
        <Terminal.Type text="Start the held checkout round." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Round 1 · ● running" />
        <Terminal.WaitForText text="Queue gate held" />
        <Terminal.Type text="Check the tax first." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="[U] Check the tax first." as="firstWaiting" />
        <Terminal.WaitForText text="X" row={firstWaiting.row} />

        <All>
          <Spawn><XMD.Repl.SidekickPrompt text="Send results later." /></Spawn>
          <Spawn>
            <Terminal.WaitForText text="[C] Send results later." as="twoWaiting" />
            <Terminal.WaitForText text="X" row={twoWaiting.row} />
            <Terminal.WaitForText text="[U] Check the tax first." row={twoWaiting.row - 1} />
            <Terminal.WaitForText text="X" row={twoWaiting.row - 1} />
            <Terminal.Screenshot name="queue-06-waiting" />
            <File path="queue-release">release</File>
            <Terminal.WaitForText text="X" row={twoWaiting.row - 1} present={false} />

            <Each in={[[160, 36], [120, 30], [72, 20]]} let="size">
              <Terminal.Resize columns={size[0]} rows={size[1]} />
              <Repl.Focus.Message />
              <Terminal.WaitForText text="[C] Send results later." as="remaining" />
              <Terminal.WaitForText text="X" row={remaining.row} />
              <Terminal.WaitForText text="[U] Check the tax first." count={1} />
              <Terminal.WaitForText text="[R] Round 1" as="round" />
              <Terminal.WaitForText text="↳ [X] Round 1 result sent to Sidekick" row={round.row + 1} as="receipt" />
              <Terminal.WaitForText text="sent with Round 1 result" as="sent" />
              <AssertEquals actual={receipt.row < sent.row && sent.row < remaining.row} expected={true} />
              <Terminal.WaitForText text="Tax check first." present={false} />
              <Terminal.Screenshot name={"queue-06-combined-" + size[0]} />
            </Each>
            <Terminal.Resize columns={160} rows={36} />
            <XMD.Repl.SidekickStatus as="beforeAnswer" />
            <AssertEquals actual={beforeAnswer.canonical[0].completed.length} expected={2} />
            <File path="queue-answer.md">release</File>
            <Terminal.WaitForText text="[S] Tax check first." />
            <Terminal.WaitForText text="Client request received." />
            <Terminal.Screenshot name="queue-06-answered" />
          </Spawn>
        </All>
        <XMD.Repl.SidekickStatus as="afterAnswer" />
        <AssertEquals actual={afterAnswer.canonical[0].completed.length} expected={4} />
        <Repl.Focus.Message />
        <Terminal.Key key="Ctrl+C" />
      </XMD.Repl>

      <AssertEquals actual={closed.exitCode} expected={0} />
      <XMD.Repl resume={closed.resume} columns={72} rows={20}>
        <Repl.Focus.Message />
        <Terminal.WaitForText text="[U] Check the tax first." as="savedMessage" />
        <Terminal.WaitForText text="[S] Tax check first." count={1} />
        <Terminal.WaitForText text="[C] Send results later." count={1} />
        <Terminal.Scroll at={savedMessage} delta={-1} />
        <Terminal.WaitForText text="[R] Round 1" />
        <Terminal.WaitForText text="│[U] Check the tax first. · sent with Round 1 result" count={1} />
        <Terminal.WaitForText text="│[U] Check the tax first." as="linkedPerson" />
        <Terminal.Screenshot name="queue-06-reopened" />
        <Terminal.Click at={linkedPerson} />
        <Terminal.WaitForText text="You · Message" />
        <Terminal.Key key="Escape" />
        <Terminal.WaitForText text="You · Message" present={false} />
        <Terminal.WaitForText text="↳ [X] Round 1 result sent to Sidekick with 1 waiting message" as="savedReceipt" />
        <Terminal.Click at={savedReceipt} />
        <Terminal.WaitForText text="Entry entry-1 completed." />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>

<Test name="Uncertainty arriving after a newer message stays with the source Round" timeout="100s">
  <Cwd as="checkout" />
  <TempDir>
    <File path="queue-follow.md">{combinedRoundPeer}</File>
    <Cwd as="scratch" />
    <XMD.Build checkout={checkout}>
      <XMD.Repl sidekick-agent={scratch + "/queue-follow.md"} columns={160} rows={36} expectExit={true} as="closed">
        <Terminal.Type text="Start the held checkout round." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Queue gate held" />
        <Terminal.Type text="Check the tax first." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="[U] Check the tax first." />
        <File path="queue-release">release</File>
        <Terminal.WaitForText text="Check the tax first. · sent with Round 1 result" />
        <Terminal.WaitForText text="Feedback receipt unknown." present={false} />
        <Terminal.WaitForText text="Stop" as="stop" />
        <Terminal.Click at={stop} />
        <Terminal.WaitForText text=" Stop " present={false} />
        <Terminal.WaitForText text="Feedback receipt unknown." count={1} />
        <Each in={[[160,36],[72,20]]} let="size">
          <Terminal.Resize columns={size[0]} rows={size[1]} />
          <Repl.Focus.Message />
          <Terminal.WaitForText text="Feedback receipt unknown." count={1} />
          <Terminal.WaitForText text="[R] Round 1 · ✓ completed" as="round" />
          <Terminal.WaitForText text="Feedback receipt unknown." at={{row:round.row+1,column:round.column+4}} />
          <Terminal.WaitForText text="│[U] Check the tax first." at={{row:round.row+3,column:round.column-1}} />
          <Terminal.Screenshot name={"late-receipt-"+size[0]} />
        </Each>
        <Terminal.Key key="Ctrl+C" />
      </XMD.Repl>
      <XMD.Repl resume={closed.resume} columns={160} rows={36}>
        <Repl.Focus.Message />
        <Terminal.WaitForText text="[R] Round 1 · ✓ completed" as="round" />
        <Terminal.WaitForText text="Feedback receipt unknown." count={1} />
        <Terminal.WaitForText text="Feedback receipt unknown." at={{row:round.row+1,column:round.column+4}} />
        <Terminal.WaitForText text="│[U] Check the tax first." at={{row:round.row+3,column:round.column-1}} />
        <Terminal.Screenshot name="late-receipt-reopened" />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>

<Cwd as="checkout" />
<Let as="fixtureRoot" value={checkout + "/examples/repl-bench/fixtures"} />

<Test name="#931 a Sidekick exchange groups three real turns and lets the reader inspect them" timeout="75s">
  <Terminal columns={160} rows={36}>
    <XMD.Repl scenario={fixtureRoot + "/repl-ui-conversation.md"} waitTimeout="20s" expectExit={true} as="closed">
      <Repl.Focus.Message />
      <Terminal.Type text="Review checkout." />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="Checkout review complete." />
      <XMD.Repl.EntryOutput entry={1} as="entry" />
      <AssertEquals actual={entry.status} expected="completed" />
      <AssertStringIncludes actual={entry.text} expected="Checkout output witness." />
      <Terminal.Region name="transcript">
        <Terminal.WaitForText text="[U] Review checkout." />
        <Terminal.WaitForText text="[S] Checkout review complete." count={1} />
        <Terminal.WaitForText text="[X] Round 1 result sent" as="feedback" />
      </Terminal.Region>
      <Terminal.Screenshot name="finished-exchange" />

      <Terminal.Click at={feedback} />
      <Terminal.WaitForText text="Entry entry-1 completed." />
      <Terminal.Screenshot name="recorded-feedback" />

      <Terminal.Region name="transcript">
        <Terminal.WaitForText text="[S] Checkout review complete." as="reply" />
      </Terminal.Region>
      <Terminal.Click at={reply} />
      <Terminal.WaitForText text="linked entry Round 1" as="wholeLink" />
      <Terminal.WaitForText text="Checkout review complete." row={wholeLink.row + 2} as="shownOutput" />
      <Terminal.WaitForText text="SAVED TURNS" as="savedHeading" />
      <AssertEquals actual={Math.sign(savedHeading.row - shownOutput.row)} expected={1} />
      <Terminal.Screenshot name="exchange-with-output" />
      <Terminal.Click at={wholeLink} />
      <Terminal.WaitForText text="SAVED TURNS" present={false} />
      <Terminal.WaitForText text="› Round 1 · ✓ completed" row={1} />
      <Terminal.Click at={reply} />
      <Terminal.WaitForText text="Turn 2" as="savedTurn" />
      <Terminal.Click at={savedTurn} />
      <Terminal.WaitForText text="saved turn 2 of 3" />
      <Terminal.WaitForText text="Turn 2 · this turn · prompted by [X]" as="currentTurn" />
      <Terminal.WaitForText text="REPL.Environment result" row={currentTurn.row + 1} />
      <Terminal.WaitForText text="linked entry Round 1" />
      <Terminal.Screenshot name="saved-turn-2" />
      <Terminal.WaitForText text="New round draft" present={false} />
      <Repl.Focus.Draft />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="saved turn 2 of 3" present={false} />
      <Terminal.WaitForText text="New round draft" />
      <Terminal.Type text="visible-draft-witness" />
      <Terminal.WaitForText text="visible-draft-witness" />

      <Terminal.Resize columns={120} rows={30} />
      <Terminal.WaitForText text="Discard" row={29} />
      <Terminal.Region name="transcript">
        <Terminal.WaitForText text="[S] Checkout review" as="mediumReply" />
      </Terminal.Region>
      <Terminal.Click at={mediumReply} />
      <Terminal.WaitForText text="Turn 2 · prompted by [X]" as="mediumTurn" />
      <Terminal.WaitForText text="REPL.Environment result" row={mediumTurn.row + 1} />
      <Terminal.Screenshot name="wrapped-turns" />
      <Terminal.Click at={mediumTurn} />
      <Terminal.WaitForText text="saved turn 2 of 3" />
      <Terminal.WaitForText text="Turn 2 · this turn" />
      <Terminal.WaitForText text="linked entry Round 1" as="savedLink" />
      <Terminal.Click at={savedLink} />
      <Terminal.WaitForText text="saved turn 2 of 3" present={false} />
      <Terminal.WaitForText text="› Round 1 · ✓ completed" row={1} />

      <Terminal.Resize columns={72} rows={20} />
      <Terminal.WaitForText text="History" row={19} />
      <Repl.Focus.Message />
      <Terminal.WaitForText text="↳ [X] Round 1 result sent" as="narrowFeedback" />
      <Terminal.Click at={narrowFeedback} />
      <Terminal.WaitForText text="Entry entry-1 completed." />
      <Terminal.Screenshot name="narrow-feedback" />
      <Terminal.WaitForText text="Round 1 ›" as="linked" />
      <Terminal.Click at={linked} />
      <Terminal.WaitForText text="* Rounds" row={1} />
      <Terminal.WaitForText text="Checkout output witness." />
      <Terminal.Resize columns={160} rows={36} />
      <Terminal.WaitForText text="[exit]" row={35} as="exit" />
      <Terminal.Click at={exit} />
    </XMD.Repl>
    <AssertEquals actual={closed.exitCode} expected={0} />
    <XMD.Repl resume={closed.resume}>
      <Terminal.Region name="transcript">
        <Terminal.WaitForText text="[S] Checkout review complete." count={1} />
      </Terminal.Region>
      <Terminal.WaitForText text="1 ✓" />
      <Terminal.WaitForText text="2 ✓" present={false} />
      <Terminal.Region name="transcript">
        <Terminal.WaitForText text="[X] Round 1 result sent" as="reopenedFeedback" />
      </Terminal.Region>
      <Terminal.Click at={reopenedFeedback} />
      <Terminal.WaitForText text="Entry entry-1 completed." />
    </XMD.Repl>
  </Terminal>
</Test>

<Test name="the bench opens, clears the composer, and returns a reopen link at both sizes" timeout="60s">
  <Cwd as="checkout" />
  <XMD.Build checkout={checkout}>
    <Each in={[{columns: 160, rows: 36}, {columns: 72, rows: 20}]} let="viewport">
      <Terminal columns={viewport.columns} rows={viewport.rows}>
        <XMD.Repl expectExit={true} as="closed">
          <Terminal.Focus target="sidekick-composer" />
          <Terminal.Type text="repl-bench check;" />
          <Terminal.Region name="sidekick-composer">
            <Terminal.WaitForText text="repl-bench check;" />
            <Terminal.Key key="Ctrl+C" />
            <Terminal.WaitForText text="repl-bench check;" present={false} />
          </Terminal.Region>
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>
        <AssertEquals actual={closed.exitCode} expected={0} />
        <AssertStringIncludes actual={closed.location} expected="xmd://repl/" />
        <Output><Json value={{viewport, exitCode: closed.exitCode, location: closed.location}} /></Output>
      </Terminal>
    </Each>
  </XMD.Build>
</Test>
