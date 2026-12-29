<Cwd as="checkout" />
<Let as="parcelSidekick" select="code">
  `````xmd
  <WhenPrompt template="{?context}Initialize this Sidekick for an ACP attachment.{?rest}" />
  <Let as="ready" select="code">
  ```xmd
  <Output>Parcel desk ready.</Output>
  ```
  </Let>
  {ready}
  <WhenPrompt template="{?context}Count the parcels." />
  <Let as="count" select="code">
  ```xmd
  <REPL.EntryInput>Twelve parcels.</REPL.EntryInput>
  <REPL.Submit />
  ```
  </Let>
  {count}
  <WhenPrompt template="{?feedback}" />
  <Let as="counted" select="code">
  ```xmd
  <Output>Parcels counted.</Output>
  ```
  </Let>
  {counted}
  `````
</Let>

<Each in={[[160,36],[120,30],[72,20]]} let="size">
  <Test name={"A result sent to the Sidekick stays in the Transcript with usage off and on at " + size.join("x")} timeout="90s">
    <TempDir>
      <Cwd as="scratch" />
      <File path="parcels.md">{parcelSidekick}</File>
      <XMD.Repl columns={size[0]} rows={size[1]} scenario={scratch + "/parcels.md"} waitTimeout="10s">
        <Repl.Focus.Message />
        <Terminal.Type text="Count the parcels." />
        <Terminal.Key key="Enter" />
        <XMD.Repl.Entry entry={1} status="completed" timeout="30s" />
        <XMD.Repl.SidekickStatus as="chat" />
        <AssertEquals actual={chat.messages.length} expected={2} />
        <XMD.Repl.Sidekick.AwaitMessageHandled message={chat.messages.at(-1)} />
        <Terminal.WaitForText text="Parcels counted." />
        <Repl.Focus.Transcript />
        <Terminal.WaitForText text="☐ Show token usage" as="toggle" />
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="[X] Round 1 result" as="sent" />
          <Terminal.WaitForText text="Usage" present={false} />
        </Terminal.Region>
        <Terminal.Screenshot name={"sent-usage-off-" + size.join("x")} />
        <Terminal.Click at={toggle} />
        <Terminal.WaitForText text="☑ Show token usage" at={toggle} />
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="[X] Round 1 result" at={sent} />
          <Terminal.WaitForText text="Usage" row={sent.row + 1} />
        </Terminal.Region>
        <Terminal.Screenshot name={"sent-usage-on-" + size.join("x")} />
        <Terminal.Click at={toggle} />
        <Terminal.WaitForText text="☐ Show token usage" at={toggle} />
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="[X] Round 1 result" at={sent} />
        </Terminal.Region>
        <Terminal.Click at={sent} />
        <Terminal.WaitForText text="Sidekick’s work  Round 1" />
      </XMD.Repl>
    </TempDir>
  </Test>
</Each>
