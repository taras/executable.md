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

<Test name="A divider, then every Sidekick control, then the message box touching them" timeout="90s">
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
        <Terminal.WaitForText text="  Send" row={28} endOfLine={true} />
        <Terminal.WaitForText text="└" row={33} />
        <Terminal.Screenshot name="composer-idle-160x36" />
        <Terminal.Type text="Hold the next parcel." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Sidekick · working" />
        <Each in={[[160,36],[120,30],[72,20]]} let="size">
          <Terminal.Resize columns={size[0]} rows={size[1]} />
          <Repl.Focus.Message />
          <Repl.Sidekick.ReadComposer as="box" />
          <AssertEquals actual={box.bottom} expected={size[1] - 3} msg="Only the timeline and its divider sit below the box" />
          <Let as="controls" value={box.top - 2} />
          <Terminal.WaitForText text="Enqueue   Stop Sidekick" row={controls} endOfLine={true} as="actions" />
          <Terminal.WaitForText text="┌" row={controls + 1} />
          <Terminal.WaitForText text="└" row={box.bottom} />
          {/* Beside other panes one row is kept for Answer Sidekick */}
          <Let as="line" value={controls - (size[0] === 72 ? 1 : 2)} />
          <Terminal.WaitForText text="────────────────" row={line} endOfLine={true} as="divider" />
          <Terminal.WaitForText text="scripted  ∞" row={controls} as="settings" />
          <Terminal.WaitForText text="Send sidekick a message" row={box.top} as="message" />
          <Terminal.WaitForText text="Jump to latest" present={false} />
          <Terminal.Screenshot name={"composer-working-" + size.join("x")} />

          {/* One notch up sets the cue into the divider, which stays where it is, and the same notch back follows again */}
          <Terminal.Type text="kept" />
          <Terminal.WaitForText text="kept" at={{row: message.row, column: message.column - 1}} />
          <Let as="chat" value={{row: line - 2, column: message.column}} />
          <Terminal.Scroll at={chat} delta={-1} />
          <Terminal.WaitForText text="── Jump to latest ↓ ──" row={line} endOfLine={true} />
          <Terminal.WaitForText text="Jump to latest" row={line} as="jump" />
          <Terminal.WaitForText text="kept" at={{row: message.row, column: message.column - 1}} />
          <Terminal.WaitForText text="Enqueue   Stop Sidekick" at={actions} />
          <Terminal.Screenshot name={"composer-jump-" + size.join("x")} />
          <Terminal.Scroll at={chat} delta={1} />
          <Terminal.WaitForText text="Jump to latest" present={false} />
          <Terminal.WaitForText text="Sidekick · working" />
          <Terminal.Scroll at={chat} delta={-1} />
          <Terminal.WaitForText text="Jump to latest" at={jump} />
          {/* The wheel over the divider, and over the control in it, scrolls the chat too */}
          <Terminal.Scroll at={divider} delta={-1} />
          <Sleep duration="200ms" />
          <Terminal.Scroll at={divider} delta={1} />
          <Sleep duration="200ms" />
          <Terminal.WaitForText text="Jump to latest" at={jump} />
          <Terminal.Scroll at={jump} delta={1} />
          <Terminal.WaitForText text="Jump to latest" present={false} />
          <Terminal.Scroll at={chat} delta={-1} />
          <Terminal.WaitForText text="Jump to latest" at={jump} />
          <Terminal.Click at={jump} />
          <Terminal.WaitForText text="Jump to latest" present={false} />
          <Terminal.WaitForText text="Sidekick · working" />

          {/* The keyboard walks the controls in the order they are drawn */}
          <Repl.Focus.Message />
          <Each in={["Stop Sidekick","Enqueue","∞","scripted"]} let="control">
            <Terminal.Key key="Alt+ArrowUp" />
            <Terminal.WaitForText text={control} row={controls} focused={true} />
          </Each>
          <Each in={["∞","Enqueue","Stop Sidekick"]} let="control">
            <Terminal.Key key="Alt+ArrowDown" />
            <Terminal.WaitForText text={control} row={controls} focused={true} />
          </Each>
          <Terminal.Key key="Alt+ArrowDown" />
          <Terminal.Region name="sidekick-composer" focused={true}>
            <Terminal.WaitForText text="kept" />
          </Terminal.Region>

          {/* Jump to latest is the first of them and shows its focus. Enter follows again and keeps the draft */}
          <Terminal.Scroll at={chat} delta={-1} />
          <Terminal.WaitForText text="Jump to latest" at={jump} />
          <Repl.Focus.Message />
          <Each in={["Stop Sidekick","Enqueue","∞","scripted"]} let="control">
            <Terminal.Key key="Alt+ArrowUp" />
            <Terminal.WaitForText text={control} row={controls} focused={true} />
          </Each>
          <Terminal.Key key="Alt+ArrowUp" />
          <Terminal.WaitForText text="Jump to latest" at={jump} focused={true} />
          <Terminal.Screenshot name={"composer-jump-focused-" + size.join("x")} />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Jump to latest" present={false} />
          <Terminal.WaitForText text="Sidekick · working" />
          <Terminal.WaitForText text="kept" at={{row: message.row, column: message.column - 1}} />

          {/* The settings open above their button, which stays readable with the box */}
          <Terminal.Click at={settings} />
          <Terminal.WaitForText text="Apply" row={controls - 1} />
          <Terminal.WaitForText text="kept" at={{row: message.row, column: message.column - 1}} />
          <Terminal.WaitForText text="scripted" at={settings} />
          <Terminal.Screenshot name={"composer-settings-" + size.join("x")} />
          <Terminal.Key key="Escape" />
          <Terminal.WaitForText text="Apply" present={false} />
          <Repl.Focus.Message />
          <Terminal.Key key="Ctrl+C" />
          <Terminal.WaitForText text="Send sidekick a message" at={message} />
        </Each>
        <Terminal.WaitForText text="Stop Sidekick" as="stop" />
        <Terminal.Click at={stop} />
        <Terminal.WaitForText text="Stop Sidekick" present={false} />
        <Terminal.WaitForText text="  Send" row={stop.row} endOfLine={true} />
        <Terminal.Screenshot name="composer-idle-72x20" />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>
