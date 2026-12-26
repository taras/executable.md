<Cwd as="checkout" />

<Each in={[[160,36],[120,30],[72,20]]} let="size">
  <Test name={"Fields a Sidekick writes are answered in the chat at " + size.join("x")} timeout="60s">
    <XMD.Repl columns={size[0]} rows={size[1]} sidekick-agent={checkout + "/examples/repl-bench/fixtures/depot-fields.md"} waitTimeout="15s">
      <Repl.Focus.Message />
      <Terminal.Type text="Open the depot." />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="Answer Sidekick" as="open" />

      {/* The labels the reply wrote, with focus on the first line */}
      <Terminal.Click at={open} />
      <Terminal.WaitForText text="▎" focused={true} />
      <Terminal.WaitForText text="Vans  Required" />
      <Terminal.WaitForText text="How many go out first." />
      <Terminal.Screenshot name={"sidekick-fields-open-" + size.join("x")} />

      {/* Enter goes from control to control. Space checks the box and Enter leaves it as it is */}
      <Terminal.Type text="three" />
      <Terminal.WaitForText text="▎ three" focused={true} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="☐ Announce it" focused={true} />
      <Terminal.WaitForText text="Announce it  Required" present={false} />
      <Terminal.Type text=" " />
      <Terminal.WaitForText text="☑ Announce it" focused={true} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="○ East gate" focused={true} />
      <Terminal.Key key="ArrowDown" />
      <Terminal.WaitForText text="○ West gate" focused={true} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="▎" focused={true} />
      <Terminal.Type text="7319" />
      <Terminal.WaitForText text="▎ ••••" focused={true} />
      <Terminal.WaitForText text="7319" present={false} />
      <Terminal.Screenshot name={"sidekick-fields-password-" + size.join("x")} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="Submit to Sidekick" focused={true} />
      <Terminal.WaitForText text="to fix" present={false} />

      {/* Only Submit checks, and it goes to the field in error */}
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="× 1 to fix" />
      <Terminal.WaitForText text="▎ three" focused={true} as="wrong" />
      <Terminal.WaitForText text="× Enter a number, such as 42 or 3.5." at={{row:wrong.row + 1,column:wrong.column}} />
      <Terminal.Screenshot name={"sidekick-fields-invalid-" + size.join("x")} />
      <Terminal.Key key="Backspace" />
      <Terminal.Key key="Backspace" />
      <Terminal.Key key="Backspace" />
      <Terminal.Key key="Backspace" />
      <Terminal.Key key="Backspace" />
      <Terminal.Type text="3" />
      <Terminal.WaitForText text="▎ 3" focused={true} />

      {/* Closing the form clears the password and keeps the rest */}
      <Terminal.Key key="Escape" />
      <Terminal.WaitForText text="Answer Sidekick" focused={true} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="▎ 3" focused={true} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="☑ Announce it" focused={true} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="◉ West gate" focused={true} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="▎" focused={true} />
      <Terminal.WaitForText text="••••" present={false} />
      <Terminal.Type text="7319" />
      <Terminal.WaitForText text="▎ ••••" focused={true} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="Submit to Sidekick" focused={true} />
      <Terminal.Key key="Enter" />

      {/* The summary says that a password was given and not what it was */}
      <Terminal.WaitForText text="✓ You answered Sidekick" bold={true} />
      <Terminal.WaitForText text="vans 3 · announce: yes · gate w" />
      <Terminal.WaitForText text="hidden" />
      <Terminal.WaitForText text="Depot noted." />
      <Terminal.WaitForText text="7319" present={false} />
      <Terminal.WaitForText text="••••" present={false} />
      <Terminal.Screenshot name={"sidekick-fields-answered-" + size.join("x")} />
    </XMD.Repl>
  </Test>
</Each>
