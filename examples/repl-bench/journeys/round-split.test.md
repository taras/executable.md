<Test name="A Round keeps both readings and the one last used across sizes and a reopen" timeout="90s">
  <XMD.Repl columns={157} rows={45} waitTimeout="8s" expectExit={true} as="closed">
    <Repl.Focus.Draft />
    <Terminal.Key key="Enter" />
    <Terminal.Type text={Array.from({length:65}, (_, i) => "# Parcel " + (i+1)).join("\n\n")} />
    <Terminal.WaitForText text="Submit" as="submit" />
    <Terminal.Click at={submit} />
    <Terminal.WaitForText text="1 ✓" row={44} as="number" />
    <Terminal.Click at={number} />
    {/* Stacked: Source under the title, Output under its heading, following its end. No tabs. */}
    <Terminal.WaitForText text="Round 1" at={{row:2,column:38}} />
    <Terminal.WaitForText text="Source" row={2} present={false} />
    <Terminal.WaitForText text="Output" row={2} present={false} />
    <Terminal.WaitForText text="# Parcel 1" at={{row:4,column:41}} />
    <Terminal.WaitForText text="Output ──" at={{row:21,column:38}} />
    <Terminal.WaitForText text="Parcel 65" at={{row:38,column:38}} />
    <Terminal.Screenshot name="open-157x45" />
    <Terminal.Resize columns={267} rows={45} />
    <Terminal.WaitForText text="│" at={{row:2,column:168}} />
    <Terminal.WaitForText text="# Parcel 1" at={{row:4,column:54}} />
    <Terminal.WaitForText text="Output ──" at={{row:21,column:51}} />
    <Terminal.WaitForText text="Parcel 65" at={{row:38,column:51}} />
    <Terminal.WaitForText text="Source" row={4} present={false} />
    {/* One column wider the two readings stand beside each other under their own headings. */}
    <Terminal.Resize columns={268} rows={45} />
    <Terminal.WaitForText text="Source" at={{row:4,column:51}} bold={true} as="source" />
    <Terminal.WaitForText text="Output" at={{row:4,column:111}} bold={true} />
    <Terminal.WaitForText text="Round 1" row={2} />
    <Terminal.WaitForText text="# Parcel 1" at={{row:6,column:54}} />
    <Terminal.WaitForText text="Parcel 49" at={{row:6,column:111}} />
    <Terminal.WaitForText text="Parcel 65" at={{row:38,column:111}} />
    <Terminal.Screenshot name="open-268x45" />
    {/* Each reading scrolls on its own. */}
    <Terminal.Click at={source} />
    <Terminal.Key key="End" />
    <Terminal.WaitForText text="# Parcel 65" column={54} />
    <Terminal.WaitForText text="Parcel 49" at={{row:6,column:111}} />
    <Terminal.Key key="Tab" />
    <Terminal.Key key="Home" />
    <Terminal.WaitForText text="Parcel 1" at={{row:6,column:111}} />
    <Terminal.WaitForText text="# Parcel 65" column={54} />
    <Terminal.Click at={{row:8,column:70}} />
    <Terminal.Key key="Home" />
    <Terminal.WaitForText text="# Parcel 1" at={{row:6,column:54}} />
    <Terminal.WaitForText text="Parcel 1" at={{row:6,column:111}} />
    <Terminal.Screenshot name="independent" />
    {/* Stacked again, Source keeps the keyboard and Output keeps its place. */}
    <Terminal.Resize columns={157} rows={45} />
    <Terminal.WaitForText text="Output ──" at={{row:21,column:38}} />
    <Terminal.WaitForText text="Parcel 1" at={{row:22,column:38}} />
    <Terminal.Key key="End" />
    <Terminal.WaitForText text="# Parcel 65" column={41} />
    <Terminal.WaitForText text="Parcel 1" at={{row:22,column:38}} />
    <Terminal.Key key="Home" />
    <Terminal.WaitForText text="# Parcel 1" at={{row:4,column:41}} />
    <Terminal.Click at={{row:2,column:32}} />
    <Terminal.WaitForText text="Transcript" row={0} />
    <Terminal.WaitForText text="# Parcel 1" at={{row:4,column:6}} />
    <Terminal.WaitForText text="Output ──" at={{row:21,column:3}} />
    <Terminal.Screenshot name="folded-157x45" />
    <Terminal.Resize columns={219} rows={45} />
    <Terminal.WaitForText text="│" at={{row:2,column:120}} />
    <Terminal.WaitForText text="Output ──" at={{row:21,column:3}} />
    <Terminal.WaitForText text="Source" row={4} present={false} />
    <Each in={[[220,45],[240,45],[320,50]]} let="size">
      <Terminal.Resize columns={size[0]} rows={size[1]} />
      <Terminal.WaitForText text="Source" at={{row:4,column:3}} bold={true} />
      <Terminal.WaitForText text="Output" at={{row:4,column:(size[0]-100)/2+3}} bold={true} />
      <Terminal.WaitForText text="# Parcel 1" at={{row:6,column:6}} />
      <Terminal.WaitForText text="Parcel 1" at={{row:6,column:(size[0]-100)/2+3}} />
      <Terminal.WaitForText text="1 ✓" row={size[1]-1} />
      <Terminal.Screenshot name={"folded-"+size[0]+"x"+size[1]} />
    </Each>
    <Terminal.WaitForText text="Transcript" row={0} as="reopen" />
    <Terminal.Click at={reopen} />
    <Terminal.WaitForText text="Sessions" row={2} />
    <Terminal.WaitForText text="Output" at={{row:4,column:137}} as="output" />
    <Terminal.Screenshot name="open-320x50" />
    <Terminal.Click at={output} />
    <Terminal.Key key="End" />
    <Terminal.WaitForText text="Parcel 65" column={137} />
    <Terminal.WaitForText text="# Parcel 1" at={{row:6,column:54}} />
    {/* Stacked, Output keeps the keyboard; a press in Source takes it back. */}
    <Terminal.Resize columns={157} rows={45} />
    <Terminal.WaitForText text="Output ──" at={{row:21,column:38}} />
    <Terminal.WaitForText text="Parcel 65" at={{row:38,column:38}} />
    <Terminal.Key key="Home" />
    <Terminal.WaitForText text="Parcel 1" at={{row:22,column:38}} />
    <Terminal.WaitForText text="# Parcel 1" at={{row:4,column:41}} />
    <Terminal.Click at={{row:6,column:50}} />
    <Terminal.Key key="End" />
    <Terminal.WaitForText text="# Parcel 65" column={41} />
    <Terminal.WaitForText text="Parcel 1" at={{row:22,column:38}} />
    <Terminal.Key key="Ctrl+C" />
  </XMD.Repl>
  <XMD.Repl columns={268} rows={45} resume={closed.resume} waitTimeout="8s">
    <Terminal.WaitForText text="Source" at={{row:4,column:51}} />
    <Terminal.Key key="Home" />
    <Terminal.WaitForText text="# Parcel 1" at={{row:6,column:54}} />
    <Terminal.Key key="End" />
    <Terminal.WaitForText text="# Parcel 65" column={54} />
    <Terminal.WaitForText text="Parcel 1" at={{row:6,column:111}} />
    <Terminal.Screenshot name="reopened-source" />
    <Terminal.Scroll at={{row:8,column:128}} delta={1} />
    <Terminal.WaitForText text="Parcel 3" at={{row:7,column:111}} />
    <Terminal.WaitForText text="# Parcel 65" column={54} />
    <Terminal.Resize columns={267} rows={45} />
    <Terminal.WaitForText text="│" at={{row:2,column:168}} />
    <Terminal.WaitForText text="Output ──" at={{row:21,column:51}} />
    <Terminal.WaitForText text="Parcel 3" at={{row:23,column:51}} />
  </XMD.Repl>
</Test>

<Test name="The timeline opens an older failure with its Source and error under one status" timeout="90s">
  <XMD.Repl columns={320} rows={50} waitTimeout="8s">
    <Each in={['<Fail message="The van is late." />', "Parcels delivered"]} let="document">
      <Repl.Focus.Draft />
      <Terminal.Key key="Enter" />
      <Terminal.Type text={document} />
      <Terminal.WaitForText text="Submit" as="submit" />
      <Terminal.Click at={submit} />
      <Terminal.WaitForText text={document === "Parcels delivered" ? "2 ✓" : "1 ×"} row={49} />
    </Each>
    <Terminal.WaitForText text="1 ×" row={49} as="older" />
    <Terminal.Click at={older} />
    <Terminal.WaitForText text="Round 1" row={2} />
    <Terminal.WaitForText text="× failed" row={2} />
    <Terminal.WaitForText text={"<Fail"} at={{row:6,column:54}} />
    <Terminal.WaitForText text="Source" at={{row:4,column:51}} bold={true} />
    <Terminal.WaitForText text="Output" at={{row:4,column:137}} bold={true} />
    <Terminal.WaitForText text="failed: The van is late." at={{row:8,column:137}} />
    <Terminal.Screenshot name="failed-open-320x50" />
    <Terminal.Click at={{row:2,column:45}} />
    <Terminal.WaitForText text="Transcript" row={0} />
    <Terminal.WaitForText text={"<Fail"} at={{row:6,column:6}} />
    <Terminal.WaitForText text="failed: The van is late." at={{row:8,column:113}} />
    <Terminal.Screenshot name="failed-folded-320x50" />
    <Terminal.Resize columns={240} rows={45} />
    <Terminal.WaitForText text="failed: The van is late." at={{row:8,column:73}} />
    <Terminal.Screenshot name="failed-folded-240x45" />
    {/* Stacked, the error reads under the Output heading below its Source. */}
    <Terminal.Resize columns={157} rows={45} />
    <Terminal.WaitForText text={"<Fail"} at={{row:4,column:6}} />
    <Terminal.WaitForText text="Output ──" column={3} as="folded" />
    <Terminal.WaitForText text="failed: The van is late." column={3} as="foldedError" />
    <AssertEquals actual={foldedError.row > folded.row} expected={true} />
    <Terminal.Screenshot name="failed-folded-157x45" />
    <Terminal.WaitForText text="Transcript" row={0} as="transcript" />
    <Terminal.Click at={transcript} />
    <Terminal.WaitForText text="Transcript" row={2} bold={true} />
    <Terminal.WaitForText text={"<Fail"} at={{row:4,column:41}} />
    <Terminal.WaitForText text="Output ──" column={38} as="open" />
    <Terminal.WaitForText text="failed: The van is late." column={38} as="openError" />
    <AssertEquals actual={openError.row > open.row} expected={true} />
    <Terminal.Screenshot name="failed-open-157x45" />
  </XMD.Repl>
</Test>
