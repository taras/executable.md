<Each in={[[160,36],[120,30],[72,20]]} let="size">
  <Test name={"Pressing the number, title or trail of the Round being read changes nothing at " + size.join("x")} timeout="90s">
    <Let as="numbers" value={size[1] - 1} />
    <XMD.Repl columns={size[0]} rows={size[1]}>
      <Each in={["amber", "birch", "cedar"]} let="crate">
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="New round draft" focused={true} />
        <Terminal.Type text={"<Output>Crate " + crate + " is loaded.</Output>"} />
        <Terminal.WaitForText text={"Crate " + crate} />
        <Terminal.WaitForText text="Submit" as="submit" />
        <Terminal.Click at={submit} />
        <Terminal.WaitForText text={"Crate " + crate} />
        <Terminal.WaitForText text="+ New Round" />
      </Each>
      <Terminal.WaitForText text="1 ✓  2 ✓  3 ✓" row={numbers} />

      {/* By pointer: one press, a double click, then the title */}
      <Terminal.WaitForText text="2 ✓" row={numbers} as="second" />
      <Terminal.Click at={second} />
      <Terminal.WaitForText text="Round 2" row={2} as="title" />
      {/* Source shows the same words as written; the reading held is Output's, under its heading */}
      <Terminal.WaitForText text="Output ──" as="output" />
      <Terminal.WaitForText text="Crate birch" column={output.column} as="reading" />
      <Terminal.WaitForText text="2 ✓" focused={true} at={second} />
      <Terminal.WaitForText text="+ New Round" as="open" />
      <Terminal.Click at={second} />
      <Sleep duration="700ms" />
      <Terminal.Click at={second} />
      <Terminal.Click at={second} />
      <Sleep duration="300ms" />
      <Terminal.WaitForText text="Crate birch" at={reading} />
      <Terminal.WaitForText text="2 ✓" focused={true} at={second} />
      <Terminal.WaitForText text="+ New Round" at={open} />
      <Terminal.Click at={title} />
      <Sleep duration="300ms" />
      <Terminal.WaitForText text="Round 2" at={title} />
      <Terminal.WaitForText text="Crate birch" at={reading} />
      <Terminal.WaitForText text="+ New Round" at={open} />
      <Terminal.Screenshot name={"number-pressed-" + size.join("x")} />

      {/* By keyboard: Enter on the title, then on the number */}
      <Repl.Focus.SelectedWork />
      <Terminal.Key key="Enter" />
      <Sleep duration="300ms" />
      <Terminal.WaitForText text="Crate birch" at={reading} />
      <Repl.Focus.History />
      <Terminal.WaitForText text="2 ✓" focused={true} at={second} />
      <Terminal.Key key="Enter" />
      <Sleep duration="300ms" />
      <Terminal.WaitForText text="2 ✓" focused={true} at={second} />
      <Terminal.WaitForText text="Crate birch" at={reading} />
      <Terminal.WaitForText text="+ New Round" at={open} />

      {/* Another number still reads its Round, and the newest returns to it */}
      <Terminal.Key key="ArrowLeft" />
      <Terminal.WaitForText text="1 ✓" focused={true} row={numbers} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="Crate amber" />
      <Terminal.WaitForText text="3 ✓" row={numbers} as="third" />
      <Terminal.Click at={third} />
      <Terminal.WaitForText text="Crate cedar" />
      <Terminal.WaitForText text="3 ✓" focused={true} at={third} />

      {/* With the editor open, its own Round's number leaves the text and caret alone */}
      <Repl.Focus.Draft />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="New round draft" focused={true} />
      <Terminal.Type text="Check the seals" />
      <Terminal.Key key="ArrowLeft" />
      <Terminal.WaitForText text="Check the seals" as="draft" />
      <Terminal.Click at={third} />
      <Terminal.Click at={third} />
      <Sleep duration="300ms" />
      <Terminal.WaitForText text="Check the seals" at={draft} />
      <Terminal.WaitForText text="New round draft" focused={true} />
      <Terminal.Type text="X" />
      <Terminal.WaitForText text="Check the sealXs" at={draft} />
      <Terminal.Screenshot name={"draft-kept-" + size.join("x")} />

      {/* From the keyboard too, then another Round, whose + New Round gives the draft back */}
      <Repl.Focus.History />
      <Terminal.WaitForText text="3 ✓" focused={true} at={third} />
      <Terminal.Key key="Enter" />
      <Sleep duration="300ms" />
      <Terminal.WaitForText text="Check the sealXs" at={draft} />
      <Terminal.Click at={second} />
      <Terminal.WaitForText text="Crate birch" />
      <Terminal.WaitForText text="New round draft" present={false} />
      <Repl.Focus.Draft />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="New round draft" focused={true} />
      <Terminal.Type text="Y" />
      <Terminal.WaitForText text="Check the sealXYs" at={draft} />
    </XMD.Repl>
  </Test>
</Each>
