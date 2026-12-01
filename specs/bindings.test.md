# Bindings after a Round

## Successful Rounds

<Test name="Selecting a successful Round immediately shows its full output bindings" timeout="90s">
  <Cwd as="checkout" />
  <Let as="sources" value={[
    '<Let as="reviewParcel" value={"amber" + "-47"} />\n<Let as="depot" value={"north" + "-dock"} />',
    '<Let as="reviewParcel" value={"cobalt" + "-82"} />'
  ]} />
  <TempDir>
    <XMD.Build checkout={checkout}>
      <XMD.Repl columns={160} rows={36}>
        <Repl.Focus.Tabs />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="No messages yet." present={false} />
        <Each in={[1, 2]} let="number">
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text={"> Round " + number + " · draft"} />
          <Terminal.Type text={sources[number - 1] + "\n\n\x60\x60\x60sh exec\nprintf '%s\\n' " + number + " >> executions\n\x60\x60\x60"} />
          <Terminal.Key key="Tab" />
          <Terminal.WaitForText text="> Send" />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text={"Ready for Entry " + (number + 1)} />
        </Each>
        <Each in={["select-second", "select-first", "return-to-second"]} let="visit">
          <Let as="number" value={visit === "select-first" ? 1 : 2} />
          <Terminal.WaitForText text="Entries" row={1} as="catalog" />
          <Terminal.Click at={catalog} />
          <Terminal.WaitForText text={number + ". [ok]"} as="entry" />
          <Terminal.Click at={entry} />
          <Terminal.WaitForText text={"› Entry " + number} />
          <Terminal.Screenshot name={visit} />
          <Terminal.WaitForText text={number === 1 ? 'reviewParcel = "amber-47"' : 'reviewParcel = "cobalt-82"'} />
          <Terminal.WaitForText text={number === 1 ? 'reviewParcel = "cobalt-82"' : 'reviewParcel = "amber-47"'} present={false} />
          <Terminal.Region name="bindings">
            <Terminal.WaitForText text={'depot = "north-dock"'} />
            <Terminal.WaitForText text="Input" present={false} />
            <Terminal.WaitForText text="Output" present={false} />
          </Terminal.Region>
          <Each in={[["reviewParcel", number === 1 ? "amber-47" : "cobalt-82"], ["depot", "north-dock"]]} let="binding">
            <Terminal.WaitForText text={binding[0] + " = " + JSON.stringify(binding[1])} as="bindingRow" />
            <Terminal.Click at={bindingRow} />
            <Terminal.WaitForText text={"Binding · " + binding[0]} />
            <Terminal.WaitForText text={JSON.stringify(binding[1])} />
            <Terminal.Key key="Escape" />
            <Terminal.WaitForText text="[close]" present={false} />
          </Each>
        </Each>
        <File path="executions" as="executions" />
        <AssertEquals actual={executions} expected={"1\n2\n"} />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>

## Failed and explicitly stopped Rounds

A failure carries its computed root values. An explicit Stop carries the earlier
state and the exports recorded before cancellation. The successor independently
reads the values to verify that the selected snapshot agrees with inheritance.

<Each in={["failed", "stopped"]} let="outcome">
  <Test name={"Selecting a " + outcome + " Round shows the full bindings available to its successor"} timeout="90s">
    <Cwd as="checkout" />
    <Let as="parcel" value={outcome === "failed" ? "failed-let" : "amber-47"} />
    <Let as="stamp" value={outcome + "-export"} />
    <Let as="sources" value={[
      '<Let as="parcel" value={"amber" + "-47"} />\n<Let as="depot" value={"north" + "-dock"} />',
      '<Let as="parcel" value={"' + outcome + '" + "-let"} />\n\n\x60\x60\x60js eval\nconst stamp = "' + outcome + '" + "-export";\n\x60\x60\x60\n\n\x60\x60\x60sh exec\nprintf "2\\n" >> executions\n' +
        (outcome === "stopped" ? "printf 'gate-%s\\n' 'ready'\nsleep 120\n\x60\x60\x60" : '\x60\x60\x60\n\n<Fail message="parcel refused" />'),
      "P:{parcel}\n\nS:{stamp}\n\nD:{depot}"
    ]} />
    <TempDir>
      <XMD.Build checkout={checkout}>
        <XMD.Repl columns={160} rows={36}>
          <Repl.Focus.Tabs />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="No messages yet." present={false} />
          <Each in={[1, 2, 3]} let="number">
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text={"> Round " + number + " · draft"} />
            <Terminal.Type text={sources[number - 1]} />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text="> Send" />
            <Terminal.Key key="Enter" />
            <If condition={number === 2}>
              <If condition={outcome === "stopped"}>
                <Terminal.WaitForText text="gate-ready" />
                <Terminal.WaitForText text="Stop" as="stop" />
                <Terminal.Click at={stop} />
              </If>
              <Terminal.WaitForText text={outcome === "failed" ? "FAILED" : "INTERRUPTED"} row={1} />
            </If>
            <If condition={number !== 2}>
              <Terminal.WaitForText text={number + " ✓"} />
            </If>
          </Each>
          <Terminal.WaitForText text={"P:" + parcel} />
          <Terminal.WaitForText text={"S:" + stamp} />
          <Terminal.WaitForText text="D:north-dock" />

          <Terminal.WaitForText text="Entries" row={1} as="catalog" />
          <Terminal.Click at={catalog} />
          <Terminal.WaitForText text="2. [" as="entry" />
          <Terminal.Click at={entry} />
          <Terminal.WaitForText text="› Entry 2" />
          <Terminal.WaitForText text={outcome === "failed" ? "FAILED" : "INTERRUPTED"} row={1} />
          <Terminal.Screenshot name={outcome + "-selected"} />
          <Terminal.WaitForText text={'parcel = "' + parcel + '"'} />
          <Terminal.WaitForText text={'stamp = "' + stamp + '"'} />
          <Terminal.Region name="bindings">
            <Terminal.WaitForText text={'depot = "north-dock"'} />
            <Terminal.WaitForText text={outcome === "failed" ? 'parcel = "amber-47"' : 'parcel = "stopped-let"'} present={false} />
            <Terminal.WaitForText text="Input" present={false} />
            <Terminal.WaitForText text="Output" present={false} />
            <Terminal.WaitForText text="parcel refused" present={false} />
            <Terminal.WaitForText text="Stopped" present={false} />
          </Terminal.Region>
          <Each in={[["parcel", parcel], ["stamp", stamp], ["depot", "north-dock"]]} let="binding">
            <Terminal.WaitForText text={binding[0] + " = " + JSON.stringify(binding[1])} as="bindingRow" />
            <Terminal.Click at={bindingRow} />
            <Terminal.WaitForText text={"Binding · " + binding[0]} />
            <Terminal.WaitForText text={JSON.stringify(binding[1])} />
            <Terminal.Key key="Escape" />
            <Terminal.WaitForText text="[close]" present={false} />
          </Each>
          <File path="executions" as="executions" />
          <AssertEquals actual={executions} expected={"2\n"} />
        </XMD.Repl>
      </XMD.Build>
    </TempDir>
  </Test>
</Each>
