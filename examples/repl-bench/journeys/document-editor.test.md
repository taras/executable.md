<Cwd as="checkout" />
<Let as="fixture" value={checkout + "/examples/repl-bench/fixtures/document-editor.md"} />

<Each in={[[160,36],[120,30],[72,20]]} let="size">
  <Test name={"A document keeps its text and caret behind a Round and the draft at " + size.join("x")} timeout="120s">
    <TempDir>
      <Let as="numbers" value={size[1] - 1} />
      <File path="docs/release.md">
# Release

Check that every test has passed and that the changelog names each change before you publish the packages.

Tell the channel.
</File>
      <File path="docs/checklist.md">Bring the ladder.</File>
      <XMD.Repl columns={size[0]} rows={size[1]} sidekick-agent={fixture} waitTimeout="10s">
        {/* A Round that works until the end of the journey */}
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="New round draft" focused={true} />
        <Terminal.Type text={"\x60\x60\x60sh exec\nwhile [ ! -f loaded ]; do sleep 0.05; done\n\x60\x60\x60\n\nVan loaded."} />
        <Terminal.WaitForText text="Van loaded." />
        <Terminal.WaitForText text="Submit" as="submit" />
        <Terminal.Click at={submit} />
        <Terminal.WaitForText text="1 ⠋" row={numbers} as="round" />

        {/* Sidekick opens it: the message being typed keeps focus, and 72 columns stay in the chat */}
        <Terminal.Focus target="sidekick-composer" />
        <Terminal.Type text="half a" />
        <XMD.Repl.SidekickPrompt text="Open the release notes." />
        <Terminal.WaitForText text="The release notes are in Rounds." />
        <Terminal.Type text=" thought" />
        <Terminal.Region name="sidekick-composer" focused={true}>
          <Terminal.WaitForText text="half a thought" />
        </Terminal.Region>
        <Terminal.Screenshot name={"opened-" + size.join("x")} />
        <If condition={size[0] === 72}>
          <Terminal.WaitForText text="Tell the channel." present={false} />
          <Terminal.WaitForText text="Rounds" row={0} as="rounds" />
          <Terminal.Click at={rounds} />
        </If>
        <Terminal.WaitForText text=" 1 # Release" />
        <Terminal.WaitForText text=" 3 Check that every test" as="wrapped" />
        <Terminal.WaitForText text=" 5 Tell the channel." as="last" />
        {/* The long line takes more rows than its number says, and only its first is numbered */}
        <AssertEquals actual={last.row > wrapped.row + 2} expected={true} msg="line 3 wraps" />
        <Terminal.WaitForText text="   " at={{row: wrapped.row + 1, column: wrapped.column}} />

        {/* From the first row of line 3 to its second, and a newline at that row's end */}
        <Repl.Focus.SelectedWork />
        <Terminal.Key key="ArrowDown" />
        <Terminal.Key key="ArrowDown" />
        <Terminal.Key key="ArrowDown" />
        <Terminal.Type text="[mid]" />
        <Terminal.WaitForText text="[mid]" at={{row: wrapped.row + 1, column: wrapped.column + 3}} />
        <Terminal.WaitForText text="docs/release.md  Edited" />
        <Terminal.Key key="End" />
        <Terminal.Key key="Enter" />
        <Terminal.Type text="New line" />
        <Terminal.WaitForText text="4 New line" />
        <Terminal.Key key="ArrowLeft" />
        <Terminal.Key key="ArrowLeft" />
        <Terminal.Screenshot name={"edited-" + size.join("x")} />

        {/* The Round: its own reading, the way back, and no document to type into */}
        <Terminal.Click at={round} />
        <Terminal.WaitForText text="[mid]" present={false} />
        <Terminal.WaitForText text="while [ ! -f loaded ]" />
        <Terminal.WaitForText text="docs/release.md  Edited" as="name" />
        <Terminal.WaitForText text="Open" row={name.row} />
        <Terminal.WaitForText text="● Round 1" row={name.row + 1} />
        <Terminal.Type text="lost" />
        <Terminal.Screenshot name={"round-" + size.join("x")} />

        {/* The draft: its text is its own */}
        <Terminal.WaitForText text="+ New Round" as="newRound" />
        <Terminal.Click at={newRound} />
        <Terminal.WaitForText text="New round draft" focused={true} />
        <Terminal.Type text="Second van" />
        <Terminal.WaitForText text="│ Second van" />
        <Terminal.WaitForText text="[mid]" present={false} />
        <Terminal.WaitForText text="docs/release.md  Edited" as="behind" />
        <Terminal.Screenshot name={"draft-" + size.join("x")} />

        {/* Back to the same text and caret */}
        <Terminal.WaitForText text="Open" row={behind.row} as="again" />
        <Terminal.Click at={again} />
        <Terminal.WaitForText text="[mid]" />
        <Terminal.WaitForText text="Second van" present={false} />
        <Terminal.Type text="~" />
        <Terminal.WaitForText text="4 New li~ne" />
        <Terminal.WaitForText text="lost" present={false} />
        <Terminal.WaitForText text="1 ⠋" row={numbers} />
        <Terminal.Screenshot name={"returned-" + size.join("x")} />

        {/* The draft kept only what was typed into it, and the Round worked throughout */}
        <Terminal.Click at={newRound} />
        <Terminal.WaitForText text="│ Second van" />
        <Terminal.WaitForText text="~" present={false} />
        <File path="loaded">yes</File>
        <Terminal.WaitForText text="1 ✓" row={numbers} />
        <Terminal.WaitForText text="│ Second van" />
        <File path="docs/release.md" as="untouched" />
        <AssertEquals actual={untouched.includes("[mid]")} expected={false} msg="editing saves nothing" />

        {/* From over the draft, the Round's number shows the Round, and the draft waits */}
        <Terminal.WaitForText text="1 ✓" row={numbers} as="settled" />
        <Terminal.Click at={settled} />
        <Terminal.WaitForText text="│ Second van" present={false} />
        <Terminal.WaitForText text="+ New Round" as="waiting" />
        <Terminal.WaitForText text="Draft" row={waiting.row} />
        <Terminal.WaitForText text="docs/release.md  Edited" as="held" />
        <Terminal.WaitForText text="Open" row={held.row} as="back" />
        <Terminal.Click at={back} />
        <Terminal.WaitForText text="4 New li~ne" />

        {/* One change back, the same one again, and onto the disk */}
        <Terminal.WaitForText text="Undo" as="undo" />
        <Terminal.Click at={undo} />
        <Terminal.WaitForText text="4 New line" />
        <Terminal.WaitForText text="Redo" as="redo" />
        <Terminal.Click at={redo} />
        <Terminal.WaitForText text="4 New li~ne" />
        <Terminal.WaitForText text="Close" as="docClose" />
        <Terminal.WaitForText text="Save" row={docClose.row} as="save" />
        <Terminal.Click at={save} />
        <Terminal.WaitForText text="Edited" present={false} />
        <File path="docs/release.md" as="saved" />
        <AssertEquals actual={saved.includes("New li~ne")} expected={true} msg="Save writes the text" />

        {/* A second file waits for the person, who saves the first. The message left unsent asks for it. */}
        <Terminal.Type text="*" />
        <Terminal.WaitForText text="4 New li~*ne" />
        <Terminal.Focus target="sidekick-composer" />
        <Terminal.Type text=": open the checklist." />
        <Terminal.WaitForText text="half a thought: open the checklist." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Answer Sidekick" as="asked" />
        <Terminal.Screenshot name={"second-" + size.join("x")} />
        <Terminal.Click at={asked} />
        <Terminal.WaitForText text="○ Save and open" as="choice" />
        <Terminal.Click at={choice} />
        <Terminal.WaitForText text="◉ Save and open" />
        <Terminal.WaitForText text="Submit to Sidekick" as="answer" />
        <Terminal.Click at={answer} />
        <Terminal.WaitForText text="The checklist is in Rounds." />
        <If condition={size[0] === 72}>
          <Terminal.WaitForText text="Rounds" row={0} as="again72" />
          <Terminal.Click at={again72} />
        </If>
        <Terminal.WaitForText text=" 1 Bring the ladder." as="first" />
        <File path="docs/release.md" as="first_saved" />
        <AssertEquals actual={first_saved.includes("New li~*ne")} expected={true} msg="Save and open saves the first file" />

        {/* A newer file is left alone, and closing asks about what is unsaved */}
        <Terminal.Click at={{row: first.row, column: first.column + 3}} />
        <Terminal.Type text="Then: " />
        <Terminal.WaitForText text=" 1 Then: Bring the ladder." />
        <File path="docs/checklist.md">Newer.</File>
        <Terminal.WaitForText text="Close" as="secondClose" />
        <Terminal.WaitForText text="Save" row={secondClose.row} as="secondSave" />
        <Terminal.Click at={secondSave} />
        <Terminal.WaitForText text="× Changed on disk" />
        <Terminal.WaitForText text="Overwrite" />
        <Terminal.Screenshot name={"changed-" + size.join("x")} />
        <Terminal.WaitForText text="Cancel" focused={true} as="keep" />
        <Terminal.Click at={keep} />
        <Terminal.WaitForText text="Close" as="close" />
        <Terminal.Click at={close} />
        <Terminal.WaitForText text="Save changes?" />
        <Terminal.Screenshot name={"closing-" + size.join("x")} />
        <Terminal.WaitForText text="Cancel" focused={true} as="cancel" />
        <Terminal.WaitForText text="Discard" row={cancel.row} column={cancel.column + 16} as="drop" />
        <Terminal.Click at={drop} />
        <Terminal.WaitForText text="Then: " present={false} />
        <Terminal.WaitForText text="Van loaded." />
      </XMD.Repl>
      <File path="docs/checklist.md" as="disk" />
      <AssertEquals actual={disk.trim()} expected="Newer." msg="closing without saving writes nothing" />
    </TempDir>
  </Test>
</Each>
