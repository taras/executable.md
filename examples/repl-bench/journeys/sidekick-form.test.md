<Cwd as="checkout" />

<Each in={[[160,36],[120,30],[72,20]]} let="size">
  <Test name={"The Sidekick's form reads as the Round's does and names what is left to fix at " + size.join("x")} timeout="60s">
    <XMD.Repl columns={size[0]} rows={size[1]} sidekick-agent={checkout + "/examples/repl-bench/fixtures/depot-question.md"} waitTimeout="15s">
      <Repl.Focus.Message />
      <Terminal.Type text="Open the depot." />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="Answer Sidekick" as="open" />
      <Terminal.Click at={open} />

      {/* The Sidekick's name heads the form and is on its button, and the first field has the caret */}
      <Terminal.WaitForText text="Sidekick asks" as="heading" />
      <Terminal.WaitForText text="Close" row={heading.row} endOfLine={true} as="close" />
      <Terminal.WaitForText text="────────" at={{row:heading.row + 1,column:heading.column}} />
      <Terminal.WaitForText text="Submit to Sidekick" endOfLine={true} as="submit" />
      <Terminal.WaitForText text="to fix" present={false} />
      <Terminal.WaitForText text="▎" focused={true} as="line" />
      <AssertEquals actual={line.column} expected={heading.column} />
      <Terminal.WaitForText text="Driver  Required" at={{row:line.row - (size[0] === 120 ? 4 : 3),column:heading.column}} />
      <Terminal.Screenshot name={"sidekick-form-open-" + size.join("x")} />

      {/* Nothing is answered: each field left out says so under itself, and the row of the button counts them */}
      <Terminal.Type text="Ada 7" />
      <Terminal.WaitForText text="▎ Ada 7" at={line} focused={true} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="× 2 to fix" at={{row:submit.row,column:heading.column}} />
      <Terminal.WaitForText text="▎ Ada 7" focused={true} />
      <Terminal.Screenshot name={"sidekick-form-invalid-" + size.join("x")} />
      {/* The next field starts below the narrow window, and a page brings it in */}
      <If condition={size[0] === 72}>
        <Terminal.Key key="PageDown" />
        <Terminal.WaitForText text="Door code  Required" />
        <Else>
          <Terminal.Key key="Alt+ArrowDown" />
          <Terminal.WaitForText text="Door code  Required" focused={true} />
          <Terminal.Key key="Alt+ArrowDown" />
        </Else>
      </If>
      <Terminal.WaitForText text="▎" focused={true} as="hidden" />
      <Terminal.WaitForText text="× does not satisfy this field" at={{row:hidden.row + 1,column:heading.column}} />
      <Terminal.Screenshot name={"sidekick-form-error-" + size.join("x")} />
      <Terminal.Type text="7319" />
      <Terminal.WaitForText text="▎ ********" focused={true} />
      <Terminal.WaitForText text="× 1 to fix" />
      <Terminal.WaitForText text="7319" present={false} />
      <Terminal.Key key="Alt+ArrowDown" />
      <Terminal.WaitForText text="○ east" focused={true} />
      <Terminal.Key key="Alt+ArrowDown" />
      <Terminal.WaitForText text="○ west" focused={true} as="choice" />
      <Terminal.Screenshot name={"sidekick-form-fields-" + size.join("x")} />
      <Terminal.Click at={choice} />
      <Terminal.WaitForText text="◉ west" focused={true} />
      <Terminal.WaitForText text="Submit to Sidekick" at={submit} />
      <Terminal.Click at={submit} />
      <Terminal.WaitForText text="Depot noted." />
      <Terminal.WaitForText text="Sidekick asks" present={false} />
    </XMD.Repl>
  </Test>
</Each>
