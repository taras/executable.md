<Each in={[[160,36],[120,30],[72,20]]} let="size">
  <Test name={"Authored fields are answered in the Round pane and checked only on Submit at " + size.join("x")} timeout="90s">
    <Let as="place" value={{row:size[1]-1,column:size[0]-8}} />
    <TempDir>
      <XMD.Repl columns={size[0]} rows={size[1]} expectExit={true} as="closed">
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Let as="formSource" select="code">
          ```xmd
          <Elicit as="release">
            Which release ships?

            <Form.Input name="version" label="Version" required />
            <Form.Input name="rollout" label="Rollout" type="number" required />
          </Elicit>

          <Elicit as="note">
            Anything to add?

            <Form.Input name="text" label="Release note" />
          </Elicit>

          <Json value={release} />

          <Json value={note} />
          ```
        </Let>
        <Terminal.Type text={formSource} />
        <Terminal.WaitForText text="Submit" as="submit" />
        <Terminal.Click at={submit} />
        <Terminal.WaitForText text="Answer" at={place} endOfLine={true} />
        <Terminal.Click at={place} />

        {/* The labels the author wrote, each over its own line, with focus on the first */}
        <Terminal.WaitForText text="Round 1 asks" as="heading" />
        <Terminal.WaitForText text="Which release ships?" as="message" />
        <Terminal.WaitForText text="Version  Required" at={{row:message.row + 2,column:message.column}} as="version" />
        <Terminal.WaitForText text="Rollout  Required" as="rollout" />
        <Terminal.WaitForText text="▎" at={{row:version.row + 1,column:version.column}} focused={true} />
        <Terminal.WaitForText text="Submit to Round 1" as="send" />
        <Terminal.Screenshot name={"authored-open-" + size.join("x")} />

        {/* Enter goes from line to line and on to Submit. Leaving an empty field checks nothing */}
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="▎" at={{row:rollout.row + 1,column:rollout.column}} focused={true} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Submit to Round 1" at={send} focused={true} />
        <Terminal.WaitForText text="×" present={false} />
        <Terminal.Screenshot name={"authored-submit-focused-" + size.join("x")} />

        {/* Submit says what is wrong under each field and goes to the first */}
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="× 2 to fix" row={send.row} />
        <Terminal.WaitForText text="▎" focused={true} as="line" />
        <Terminal.WaitForText text="× Enter a value." at={{row:line.row + 1,column:line.column}} />
        <Terminal.WaitForText text="× Enter a number, such as 42 or 3.5." />
        <Terminal.Screenshot name={"authored-both-wrong-" + size.join("x")} />

        {/* An edit clears its own field's error and leaves the other */}
        <Terminal.Type text="2.4.0" />
        <Terminal.WaitForText text="▎ 2.4.0" focused={true} />
        <Terminal.WaitForText text="× 1 to fix" row={send.row} />
        <Terminal.WaitForText text="× Enter a value." present={false} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="× Enter a number, such as 42 or 3.5." />
        <Terminal.Type text="12o" />
        <Terminal.WaitForText text="▎ 12o" focused={true} />
        <Terminal.WaitForText text="×" present={false} />

        {/* A number that is not one keeps the version and comes back to Rollout */}
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Submit to Round 1" focused={true} />
        <Terminal.WaitForText text="×" present={false} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="× 1 to fix" row={send.row} />
        <Terminal.WaitForText text="▎ 12o" focused={true} as="wrong" />
        <Terminal.WaitForText text="× Enter a number, such as 42 or 3.5." at={{row:wrong.row + 1,column:wrong.column}} />
        <Terminal.WaitForText text="▎ 2.4.0" />
        <Terminal.Screenshot name={"authored-invalid-" + size.join("x")} />

        {/* Escape and Close hide the form. The question waits and the values stay */}
        <Terminal.Key key="Escape" />
        <Terminal.WaitForText text="Round 1 asks" present={false} />
        <Terminal.WaitForText text="Answer" at={place} focused={true} />
        <Terminal.WaitForText text="1 ?" row={place.row} />
        <Terminal.Screenshot name={"authored-closed-" + size.join("x")} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="▎ 2.4.0" focused={true} />
        <Terminal.WaitForText text="▎ 12o" />
        <Terminal.WaitForText text="Close" row={heading.row} as="close" />
        <Terminal.Click at={close} />
        <Terminal.WaitForText text="Round 1 asks" present={false} />
        <Terminal.Click at={place} />
        <Terminal.WaitForText text="▎ 2.4.0" focused={true} />
        <Terminal.Screenshot name={"authored-reopened-" + size.join("x")} />

        {/* Alt+Down and Alt+Up go from line to line, and Tab to the buttons and back */}
        <Terminal.Key key="Alt+ArrowDown" />
        <Terminal.WaitForText text="▎ 12o" focused={true} />
        <Terminal.Key key="Alt+ArrowUp" />
        <Terminal.WaitForText text="▎ 2.4.0" focused={true} />
        <Terminal.Key key="Tab" />
        <Terminal.WaitForText text="Submit to Round 1" focused={true} />
        <Terminal.Key key="Shift+Tab" />
        <Terminal.WaitForText text="▎ 2.4.0" focused={true} />

        {/* A click on a line focuses it. Corrected, and sent by the button */}
        <Terminal.WaitForText text="▎ 12o" as="second" />
        <Terminal.Click at={{row:second.row,column:second.column + 6}} />
        <Terminal.WaitForText text="▎ 12o" focused={true} />
        <Terminal.Key key="Backspace" />
        <Terminal.Type text=".5" />
        <Terminal.WaitForText text="▎ 12.5" focused={true} />
        <Terminal.WaitForText text="×" present={false} />
        <Terminal.Screenshot name={"authored-corrected-" + size.join("x")} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Submit to Round 1" focused={true} />
        <Terminal.Key key="Enter" />

        {/* The next question starts empty, and the command stops while it waits */}
        <Terminal.WaitForText text="Round 1 asks" present={false} />
        <Terminal.WaitForText text="Answer" at={place} endOfLine={true} />
        <Terminal.WaitForText text="XMD REPL" row={0} as="details" />
        <Terminal.Click at={details} />
        <Terminal.WaitForText text="Exit REPL" as="exit" />
        <Terminal.Click at={exit} />
      </XMD.Repl>
      <AssertEquals actual={closed.exitCode} expected={0} />

      {/* Replay takes the saved answer and asks only what was never answered */}
      <XMD.Repl columns={size[0]} rows={size[1]} resume={closed.resume}>
        <Terminal.WaitForText text="Answer" at={place} endOfLine={true} />
        <Terminal.Click at={place} />
        <Terminal.WaitForText text="Anything to add?" />
        <Terminal.WaitForText text="Which release ships?" present={false} />
        <Terminal.WaitForText text="Release note" />
        <Terminal.WaitForText text="Release note  Required" present={false} />
        <Terminal.WaitForText text="▎" focused={true} />
        <Terminal.Screenshot name={"authored-replayed-" + size.join("x")} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Submit to Round 1" focused={true} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="1 ✓" row={place.row} />
        <Terminal.WaitForText text="Answer" row={place.row} present={false} />
        <Terminal.WaitForText text={'"version": "2.4.0"'} />
        <Terminal.WaitForText text={'"rollout": 12.5'} />
        <Terminal.Screenshot name={"authored-answered-" + size.join("x")} />
      </XMD.Repl>
    </TempDir>
  </Test>
</Each>

<Test name="A form taller than its pane brings the first wrong field back whole, and Stop ends its Round" timeout="90s">
  <Let as="place" value={{row:19,column:64}} />
  <XMD.Repl columns={72} rows={20}>
    <Repl.Focus.Draft />
    <Terminal.Key key="Enter" />
    <Let as="formSource" select="code">
      ```xmd
      <Elicit as="stops">
        How many parcels at each stop?

        <Form.Input name="harbour" label="Harbour" type="number" required />
        <Form.Input name="station" label="Station" type="number" required />
        <Form.Input name="market" label="Market" type="number" required />
        <Form.Input name="mill" label="Mill" type="number" required />
        <Form.Input name="quarry" label="Quarry" type="number" required />
        <Form.Input name="depot" label="Depot" type="number" required />
      </Elicit>

      <Json value={stops} />
      ```
    </Let>
    <Terminal.Type text={formSource} />
    <Terminal.WaitForText text="Submit" as="submit" />
    <Terminal.Click at={submit} />
    <Terminal.WaitForText text="Answer" at={place} endOfLine={true} />
    <Terminal.Click at={place} />
    <Terminal.WaitForText text="Harbour  Required" />
    <Terminal.WaitForText text="Depot  Required" present={false} />

    {/* Enter reaches fields the pane is not showing yet */}
    <Terminal.WaitForText text="Harbour  Required" as="first" />
    <Terminal.WaitForText text="▎" at={{row:first.row + 1,column:first.column}} focused={true} />
    <Each in={[["Harbour","4"],["Station","seven"],["Market","9"],["Mill","2"],["Quarry","1"],["Depot","3"]]} let="field">
      <Terminal.Type text={field[1]} />
      <Terminal.WaitForText text={"▎ " + field[1]} focused={true} as="line" />
      <Terminal.WaitForText text={field[0] + "  Required"} at={{row:line.row - 1,column:line.column}} />
      <Terminal.Key key="Enter" />
    </Each>
    <Terminal.WaitForText text="Submit to Round 1" focused={true} />
    <Terminal.WaitForText text="Station  Required" present={false} />
    <Terminal.Screenshot name="authored-tall-end-72x20" />
    <Terminal.Key key="Enter" />
    <Terminal.WaitForText text="▎ seven" focused={true} as="line" />
    <Terminal.WaitForText text="Station  Required" at={{row:line.row - 1,column:line.column}} />
    <Terminal.WaitForText text="× Enter a number, such as 42 or 3.5." at={{row:line.row + 1,column:line.column}} />
    <Terminal.WaitForText text="× 1 to fix" />
    <Terminal.Screenshot name="authored-tall-invalid-72x20" />

    {/* Closing answers nothing, and the Round's own Stop ends the question */}
    <Terminal.Key key="Escape" />
    <Terminal.WaitForText text="Answer" at={place} focused={true} />
    <Terminal.WaitForText text="Stop" as="stop" />
    <Terminal.Click at={stop} />
    <Terminal.WaitForText text="Answer" row={place.row} present={false} />
    <Terminal.WaitForText text="1 ?" row={place.row} present={false} />
    <Terminal.Screenshot name="authored-stopped-72x20" />
  </XMD.Repl>
</Test>
