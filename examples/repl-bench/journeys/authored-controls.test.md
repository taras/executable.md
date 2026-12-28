<Each in={[[160,36,"+ New Round"],[120,30,"+ New Round"],[72,20,"Sidekick"]]} let="size">
  <Test name={"A choice, a checkbox and a password are answered in the Round pane at " + size.slice(0,2).join("x")} timeout="120s">
    <Let as="place" value={{row:size[1]-1,column:size[0]-8}} />
    <Let as="shot" value={size.slice(0,2).join("x")} />
    <TempDir>
      <XMD.Repl columns={size[0]} rows={size[1]} expectExit={true} as="closed">
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Let as="formSource" select="code">
          ````xmd
          <Elicit as="release">
            Which release ships?

            <Form.Select1 name="channel" label="Channel" help="Who can install this version." required>
              <Form.Item label="Early access" value="beta" />
              <Form.Item label="Everyone" value="stable" />
            </Form.Select1>
            <Form.Input name="notify" label="Notify the team" help="Sends a message when publishing starts." type="boolean" />
            <Form.Secret name="token" label="Release token" help="Used once for this release." required />
          </Elicit>

          <Json value={release} />

          ```bash exec as="measured"
          printf %s '{release.token}' | wc -c | tr -d " \n"
          ```

          Token length: {measured.stdout}

          <Elicit as="note">
            Anything to add?

            <Form.Input name="text" label="Release note" />
          </Elicit>
          ````
        </Let>
        <Terminal.Type text={formSource} />
        <Terminal.WaitForText text="Submit" as="submit" />
        <Terminal.Click at={submit} />
        <Terminal.WaitForText text="Answer" at={place} endOfLine={true} />
        <Terminal.Click at={place} />

        {/* Labels and not values. Nothing is chosen, the box is unchecked, and it is never Required */}
        <Terminal.WaitForText text="Channel  Required" as="channel" />
        <Terminal.WaitForText text="Who can install this version." at={{row:channel.row + 1,column:channel.column}} />
        <Terminal.WaitForText text="○ Early access" at={{row:channel.row + 2,column:channel.column}} focused={true} />
        <Terminal.WaitForText text="○ Everyone" at={{row:channel.row + 3,column:channel.column}} />
        <Terminal.WaitForText text="☐ Notify the team" at={{row:channel.row + 5,column:channel.column}} />
        <Terminal.WaitForText text="Sends a message when publishing" at={{row:channel.row + 6,column:channel.column + 2}} />
        <Terminal.WaitForText text="Notify the team  Required" present={false} />
        <Terminal.Screenshot name={"controls-open-" + shot} />

        {/* An arrow moves without choosing. Space chooses and stays, and Enter chooses and goes on */}
        <Terminal.Key key="ArrowDown" />
        <Terminal.WaitForText text="○ Everyone" focused={true} />
        <Terminal.Type text=" " />
        <Terminal.WaitForText text="◉ Everyone" focused={true} />
        <Terminal.Key key="ArrowUp" />
        <Terminal.WaitForText text="○ Early access" focused={true} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="☐ Notify the team" focused={true} />
        <Terminal.WaitForText text="◉ Early access" />
        <Terminal.WaitForText text="○ Everyone" />

        {/* Space checks and unchecks. Enter goes on with the box as it is */}
        <Terminal.Type text=" " />
        <Terminal.WaitForText text="☑ Notify the team" focused={true} />
        <Terminal.Type text=" " />
        <Terminal.WaitForText text="☐ Notify the team" focused={true} />
        <Terminal.Type text=" " />
        <Terminal.WaitForText text="☑ Notify the team" focused={true} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="▎" focused={true} />

        {/* Only Submit checks, and it comes back to the password with the rest kept */}
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Submit to Round 1" focused={true} as="send" />
        <Terminal.WaitForText text="×" present={false} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="× 1 to fix" row={send.row} />
        <Terminal.WaitForText text="▎" focused={true} as="line" />
        <Terminal.WaitForText text="Release token  Required" at={{row:line.row - 2,column:line.column}} />
        <Terminal.WaitForText text="× Enter a value." at={{row:line.row + 1,column:line.column}} />
        <Terminal.WaitForText text="☑ Notify the team" />
        <Terminal.Screenshot name={"controls-invalid-" + shot} />

        {/* A dot for each character, and never the character */}
        <Terminal.Type text="dummy-7319" />
        <Terminal.WaitForText text="▎ ••••••••••" focused={true} />
        <Terminal.WaitForText text="×" present={false} />
        <Terminal.WaitForText text="dummy" present={false} />
        <Terminal.Screenshot name={"controls-filled-" + shot} />

        {/* A control outside the open drawer takes no click, so the next key is still the password's */}
        <Terminal.WaitForText text={size[2]} as="outside" />
        <Terminal.Click at={outside} />
        <Terminal.Type text="0" />
        <Terminal.WaitForText text="▎ •••••••••••" focused={true} />

        {/* Hiding the form keeps the choice and the box, and forgets the password */}
        <Terminal.Key key="Escape" />
        <Terminal.WaitForText text="Round 1 asks" present={false} />
        <Terminal.WaitForText text="Answer" at={place} focused={true} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="◉ Early access" focused={true} />
        <Terminal.WaitForText text="☑ Notify the team" />
        <Terminal.WaitForText text="•" present={false} />
        <Terminal.Screenshot name={"controls-reopened-" + shot} />

        {/* A click chooses too and sends nothing */}
        <Terminal.WaitForText text="○ Everyone" as="everyone" />
        <Terminal.Click at={everyone} />
        <Terminal.WaitForText text="◉ Everyone" focused={true} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="☑ Notify the team" focused={true} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="▎" focused={true} />
        <Terminal.WaitForText text="•" present={false} />
        <Terminal.Type text="dummy-7319" />
        <Terminal.WaitForText text="▎ ••••••••••" focused={true} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Submit to Round 1" focused={true} />
        <Terminal.Key key="Enter" />

        {/* The answer has the item's value and a boolean, and a command got the password itself */}
        <Terminal.WaitForText text="Round 1 asks" present={false} />
        <Terminal.WaitForText text="Answer" at={place} endOfLine={true} />
        <Terminal.WaitForText text="dummy" present={false} />
        <Terminal.WaitForText text="XMD REPL" row={0} as="details" />
        <Terminal.Click at={details} />
        <Terminal.WaitForText text="Exit REPL" as="exit" />
        <Terminal.Click at={exit} />
      </XMD.Repl>
      <AssertEquals actual={closed.exitCode} expected={0} />

      {/* What was saved has the choice and no password */}
      <Let as="saved" select="stdout">
        ```bash exec
        grep -rlF stable "{closed.resume.home}" | wc -l | xargs test 0 -lt && echo choice
        grep -rlF dummy-7319 "{closed.resume.home}" || echo no password
        ```
      </Let>
      <AssertStringIncludes actual={saved} expected="choice" />
      <AssertStringIncludes actual={saved} expected="no password" />

      {/* Coming back asks for the password alone, beside what was saved */}
      <XMD.Repl columns={size[0]} rows={size[1]} resume={closed.resume}>
        <Terminal.WaitForText text="Answer" at={place} endOfLine={true} />
        <Terminal.Click at={place} />
        <Terminal.WaitForText text="Round 1 asks" />
        <Terminal.WaitForText text="Which release ships?" as="message" />
        <Terminal.WaitForText text="Recorded public fields:" at={{row:message.row + 2,column:message.column}} />
        <Terminal.WaitForText text={'{"channel":"stable","notify":true}'} />
        <Terminal.WaitForText text="Release token  Required" />
        <Terminal.WaitForText text="Everyone" present={false} />
        <Terminal.WaitForText text="▎" focused={true} />
        <Terminal.Screenshot name={"controls-asked-again-" + shot} />
        <Terminal.Type text="dummy-7319" />
        <Terminal.WaitForText text="▎ ••••••••••" focused={true} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Submit to Round 1" focused={true} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Round 1 asks" present={false} />
        <Terminal.WaitForText text="Answer" at={place} endOfLine={true} />
        <Terminal.Click at={place} />
        <Terminal.WaitForText text="Anything to add?" />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Submit to Round 1" focused={true} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="1 ✓" row={place.row} />
        <Terminal.WaitForText text="Token length: 10" />
        {/* Output holds its end below the Round's Source, so it is read upward from its first row */}
        <Terminal.WaitForText text="Output ──" as="output" />
        <Terminal.Scroll at={{row:output.row + 1,column:output.column}} delta={-3} />
        <Terminal.WaitForText text={'"channel": "stable"'} />
        <Terminal.WaitForText text={'"notify": true'} />
        <Terminal.WaitForText text={'"token": "[redacted]"'} />
        <Terminal.WaitForText text="dummy" present={false} />
        <Terminal.Screenshot name={"controls-answered-" + shot} />
      </XMD.Repl>
    </TempDir>
  </Test>
</Each>
