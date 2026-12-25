<Cwd as="checkout" />

<Each in={[[160,36],[120,30],[72,20]]} let="size">
  <Test name={"The Sidekick's form is in the chat, reads as the Round's does and is answered there at " + size.join("x")} timeout="60s">
    <XMD.Repl columns={size[0]} rows={size[1]} sidekick-agent={checkout + "/examples/repl-bench/fixtures/depot-question.md"} waitTimeout="15s">
      <Repl.Focus.Message />
      <Terminal.Type text="Open the depot." />
      <Terminal.Key key="Enter" />

      {/* It is on the screen by itself, joined to its heading by an edge, and the message box keeps the keys */}
      <Terminal.WaitForText text="? Sidekick asks" bold={true} as="heading" />
      <Terminal.WaitForText text="Submit to Sidekick" as="arrived" />
      <Terminal.WaitForText text="┃" at={{row:heading.row + 1,column:heading.column - 2}} />
      <Terminal.WaitForText text="┃" at={{row:arrived.row,column:heading.column - 2}} />
      <Terminal.WaitForText text="Close" at={{row:arrived.row,column:arrived.column - 8}} />
      <Terminal.WaitForText text="Answer Sidekick" as="open" />
      <Terminal.WaitForText text="Stop Sidekick" />
      <Terminal.WaitForText text="waiting for your answer" present={false} />
      <Terminal.WaitForText text="to fix" present={false} />
      <Terminal.Type text="kept-message" />
      <Terminal.WaitForText text="kept-message" />
      <Terminal.Screenshot name={"sidekick-form-arrived-" + size.join("x")} />

      {/* Answer Sidekick puts the keys in the first field, and is away while they are there */}
      <Terminal.Click at={open} />
      <Terminal.WaitForText text="▎" focused={true} as="line" />
      <AssertEquals actual={line.column} expected={heading.column} />
      <Terminal.WaitForText text="Driver  Required" at={{row:line.row - (size[0] === 120 ? 4 : 3),column:heading.column}} />
      <Terminal.WaitForText text="Answer Sidekick" present={false} />
      <Terminal.Screenshot name={"sidekick-form-open-" + size.join("x")} />

      {/* Nothing is answered: the first field in error has the keys and its error, and the row of the buttons counts them */}
      <Terminal.Type text="Ada 7" />
      <Terminal.WaitForText text="▎ Ada 7" at={line} focused={true} />
      <Terminal.Key key="Tab" />
      <Terminal.WaitForText text="Submit to Sidekick" focused={true} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="× 2 to fix" as="count" />
      <Terminal.WaitForText text="Submit to Sidekick" row={count.row} />
      <Terminal.WaitForText text="▎" focused={true} as="code" />
      <Terminal.WaitForText text="Door code  Required" at={{row:code.row - 1,column:heading.column}} />
      <Terminal.WaitForText text="× Enter a value." at={{row:code.row + 1,column:heading.column}} />
      <Terminal.Screenshot name={"sidekick-form-invalid-" + size.join("x")} />
      <Terminal.Type text="7319" />
      <Terminal.WaitForText text="▎ ••••" focused={true} />
      <Terminal.WaitForText text="× 1 to fix" />
      <Terminal.WaitForText text="7319" present={false} />
      <Terminal.Screenshot name={"sidekick-form-password-" + size.join("x")} />

      {/* Escape folds it to its heading and message. What was typed comes back, and the password does not */}
      <Terminal.Key key="Escape" />
      <Terminal.WaitForText text="Answer Sidekick" focused={true} />
      <Terminal.WaitForText text="? Sidekick asks" />
      <Terminal.WaitForText text="Who opens the depot?" />
      <Terminal.WaitForText text="Submit to Sidekick" present={false} />
      <Terminal.WaitForText text="Door code" present={false} />
      <Terminal.WaitForText text="kept-message" />
      <Terminal.Screenshot name={"sidekick-form-closed-" + size.join("x")} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="▎ Ada 7" focused={true} as="driver" />
      <Terminal.WaitForText text="× 1 to fix" />
      <Terminal.WaitForText text="•" present={false} />

      {/* Every field and both buttons are in reach of the keys, however short the chat is */}
      <Terminal.Key key="Alt+ArrowDown" />
      <Terminal.WaitForText text="▎ Ada 7" at={driver} focused={true} present={false} />
      <Terminal.WaitForText text="▎" focused={true} />
      <Terminal.Type text="7319" />
      <Terminal.WaitForText text="▎ ••••" focused={true} />
      <Terminal.Key key="Alt+ArrowDown" />
      <Terminal.WaitForText text="○ east" focused={true} />
      <Terminal.Key key="ArrowDown" />
      <Terminal.WaitForText text="○ west" focused={true} />
      <Terminal.WaitForText text="Submit to Sidekick" />
      <Terminal.Screenshot name={"sidekick-form-fields-" + size.join("x")} />
      <Terminal.Type text=" " />
      <Terminal.WaitForText text="◉ west" focused={true} />
      <Terminal.WaitForText text="to fix" present={false} />
      <Terminal.Key key="Tab" />
      <Terminal.WaitForText text="Submit to Sidekick" focused={true} />
      <Terminal.Key key="ArrowLeft" />
      <Terminal.WaitForText text="Close" focused={true} />
      <Terminal.Key key="ArrowRight" />
      <Terminal.WaitForText text="Submit to Sidekick" focused={true} />
      <Terminal.Key key="Enter" />

      {/* The answer is one short summary where the question was, and says nothing of the password's length */}
      <Terminal.WaitForText text="✓ You answered Sidekick" bold={true} as="answered" />
      <Terminal.WaitForText text="Who opens the depot?" at={{row:answered.row + 1,column:answered.column}} />
      <Terminal.WaitForText text="driver Ada 7 · code: provided, hidden" at={{row:answered.row + 2,column:answered.column}} />
      <Terminal.WaitForText text={size[0] === 120 ? "west" : " · gate west"} row={answered.row + (size[0] === 120 ? 3 : 2)} />
      <Terminal.WaitForText text="Depot noted." />
      <Terminal.WaitForText text="✓ You answered Sidekick" />
      <Terminal.WaitForText text="? Sidekick asks" present={false} />
      <Terminal.WaitForText text="Answer Sidekick" present={false} />
      <Terminal.WaitForText text="7319" present={false} />
      <Terminal.WaitForText text="•" present={false} />
      <Terminal.Type text="-after" />
      <Terminal.WaitForText text="kept-message-after" />
      <Terminal.Screenshot name={"sidekick-form-answered-" + size.join("x")} />
    </XMD.Repl>
  </Test>
</Each>
