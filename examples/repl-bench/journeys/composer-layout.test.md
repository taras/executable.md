<Cwd as="checkout" />
<Let as="parcelSidekick" select="code">
  ````xmd
  <WhenPrompt template="{?context}Initialize this Sidekick for an ACP attachment.{?rest}" />
  <Let as="ready" select="code">
  ```xmd
  <Output>Parcel log ready.</Output>
  ```
  </Let>
  {ready}
  <WhenPrompt template={"{?context}The person says:\n\nRead the parcel log."} />
  <Let as="log" select="code">
  ```xmd
  <Output>
  - Parcel 1 weighed.
  - Parcel 2 weighed.
  - Parcel 3 weighed.
  - Parcel 4 weighed.
  - Parcel 5 weighed.
  - Parcel 6 weighed.
  - Parcel 7 weighed.
  - Parcel 8 weighed.
  - Parcel 9 weighed.
  - Parcel 10 weighed.
  - Parcel 11 weighed.
  - Parcel 12 weighed.
  - Parcel 13 weighed.
  - Parcel 14 weighed.
  - Parcel 15 weighed.
  - Parcel 16 weighed.
  - Parcel 17 weighed.
  - Parcel 18 weighed.
  - Parcel 19 weighed.
  - Parcel 20 weighed.
  - Parcel 21 weighed.
  - Parcel 22 weighed.
  - Parcel 23 weighed.
  - Parcel 24 weighed.
  - Parcel 25 weighed.
  - Parcel 26 weighed.
  - Parcel 27 weighed.
  - Parcel 28 weighed.
  - Parcel 29 weighed.
  - Parcel 30 weighed.
  - Parcel 31 weighed.
  - Parcel 32 weighed.
  - Parcel 33 weighed.
  - Parcel 34 weighed.
  - Parcel 35 weighed.
  - Parcel 36 weighed.
  - Parcel 37 weighed.
  - Parcel 38 weighed.
  - Parcel 39 weighed.
  - Parcel 40 weighed.
  </Output>
  ```
  </Let>
  {log}
  <WhenPrompt template={"{?context}The person says:\n\nHold the next parcel."} />

  <Sleep duration="80s" />
  ````
</Let>

<Test name="Controls touch the message box from below and jump to latest touches it from above" timeout="90s">
  <TempDir>
    <Cwd as="scratch" />
    <File path="parcels.md">{parcelSidekick}</File>
    <XMD.Build checkout={checkout}>
      <XMD.Repl columns={160} rows={36} scenario={scratch + "/parcels.md"} waitTimeout="15s">
        <Repl.Focus.Message />
        <Terminal.Type text="Read the parcel log." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Parcel 40 weighed." />
        <Terminal.WaitForText text="Stop Sidekick" present={false} />
        <Terminal.WaitForText text="∞  Send" row={34} endOfLine={true} />
        <Terminal.Screenshot name="composer-idle-160x36" />
        <Terminal.Type text="Hold the next parcel." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="[S] working" />
        <Each in={[[160,36],[120,30],[72,20]]} let="size">
          <Terminal.Resize columns={size[0]} rows={size[1]} />
          <Repl.Focus.Message />
          <Let as="controls" value={size[1] - 2} />
          <Terminal.WaitForText text="Stop Sidekick  ∞  Enqueue" row={controls} endOfLine={true} as="actions" />
          <Repl.Sidekick.ReadComposer as="box" />
          <AssertEquals actual={box.bottom + 1} expected={controls} msg="The controls touch the box from below" />
          <Terminal.WaitForText text="└" row={box.bottom} />
          <Terminal.WaitForText text="scripted" row={controls} as="settings" />
          <Terminal.WaitForText text="Send sidekick a message" row={box.top} as="message" />
          <Terminal.WaitForText text="jump to latest" present={false} />
          <Terminal.Screenshot name={"composer-working-" + size.join("x")} />

          {/* One notch up shows the cue on the box's edge, and the same notch back follows again */}
          <Terminal.Type text="kept" />
          <Terminal.WaitForText text="kept" at={{row: message.row, column: message.column - 1}} />
          <Let as="chat" value={{row: message.row - 5, column: message.column}} />
          <Terminal.Scroll at={chat} delta={-1} />
          <Terminal.WaitForText text="jump to latest" row={box.top - 2} endOfLine={true} as="jump" />
          <Terminal.WaitForText text="kept" at={{row: message.row, column: message.column - 1}} />
          <Terminal.WaitForText text="Stop Sidekick" at={actions} />
          <Terminal.Screenshot name={"composer-jump-" + size.join("x")} />
          <Terminal.Scroll at={chat} delta={1} />
          <Terminal.WaitForText text="jump to latest" present={false} />
          <Terminal.WaitForText text="[S] working" />
          <Terminal.Scroll at={chat} delta={-1} />
          <Terminal.WaitForText text="jump to latest" at={jump} />
          {/* The wheel over the control's own row still scrolls the chat under it */}
          <Terminal.Scroll at={jump} delta={1} />
          <Terminal.WaitForText text="jump to latest" present={false} />
          <Terminal.Scroll at={chat} delta={-1} />
          <Terminal.WaitForText text="jump to latest" at={jump} />
          <Terminal.Click at={jump} />
          <Terminal.WaitForText text="jump to latest" present={false} />
          <Terminal.WaitForText text="[S] working" />

          {/* The keyboard walks the controls in the order they are drawn */}
          <Repl.Focus.Message />
          <Each in={["scripted","Stop Sidekick","∞","Enqueue"]} let="control">
            <Terminal.Key key="Alt+ArrowDown" />
            <Terminal.WaitForText text={control} row={controls} focused={true} />
          </Each>

          {/* The settings open above the box, which stays readable */}
          <Terminal.Click at={settings} />
          <Terminal.WaitForText text="Apply" row={box.top - 2} />
          <Terminal.WaitForText text="kept" at={{row: message.row, column: message.column - 1}} />
          <Terminal.WaitForText text="scripted" at={settings} />
          <Terminal.Screenshot name={"composer-settings-" + size.join("x")} />
          <Terminal.Key key="Escape" />
          <Terminal.WaitForText text="Apply" present={false} />
          <Repl.Focus.Message />
          <Terminal.Key key="Ctrl+C" />
          <Terminal.WaitForText text="Send sidekick a message" at={message} />
        </Each>
        <Terminal.Click at={{row: 18, column: 50}} />
        <Terminal.WaitForText text="Stop Sidekick" present={false} />
        <Terminal.WaitForText text="∞  Send" row={18} endOfLine={true} />
        <Terminal.Screenshot name="composer-idle-72x20" />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>
