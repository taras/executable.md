<Cwd as="checkout" />
<ReplBench.PeerRun as="peerRun" />
<Let as="command" value={peerRun + " ./peer.cjs"} />
<File path="packages/cli/tests/fixtures/sidekick-config-peer.cjs" as="peer" />
<Each in={[[72,20],[120,30],[160,36]]} let="size">
  <Test name={"Model settings at " + size.join("x")} timeout="90s">
    <Let as="agent" value={peer.replace('case "session/prompt":', 'case "session/prompt": return;')} />
    <TempDir>
      <File path="peer.cjs">{agent}</File>
      <XMD.Build checkout={checkout}>
        <XMD.Repl columns={size[0]} rows={size[1]} sidekick-agent={command} waitTimeout="7s">
          <Repl.Focus.Message />
          <Terminal.Type text="kept" />
          <Terminal.WaitForText text="Sidekick" row={2} as="tab" />
          <If condition={size[0] !== 72}>
            <Terminal.WaitForText text="No Round yet" row={2} />
            <Terminal.WaitForText text="› No Round yet" present={false} />
          </If>
          <Terminal.WaitForText text="peer.cjs" as="open" />
          <Terminal.Click at={open} />
          <Terminal.WaitForText text="Balanced" />
          <Terminal.WaitForText text="Refresh" row={open.row - 2} />
          <Terminal.WaitForText text="────────" row={open.row - 1} />
          <Terminal.WaitForText text="Agent" as="field" />
          <Terminal.WaitForText text="────────" row={field.row - 1} />
          <Terminal.WaitForText text="━━━━━━━━" at={{row:tab.row + 1,column:tab.column}} />
          <Terminal.WaitForText text="↓ more" present={false} />
          <Terminal.Screenshot name={"listed-" + size.join("x")} />
          <Terminal.WaitForText text="○ Fast" as="fast" />
          <Terminal.Click at={fast} />
          <Terminal.WaitForText text="◉ Fast" />
          <Terminal.WaitForText text="Refresh" as="refresh" />
          <Terminal.Click at={refresh} />
          <Terminal.WaitForText text="○ High" as="high" />
          <Terminal.Click at={high} />
          <Terminal.WaitForText text="◉ High" />
          <Terminal.WaitForText text="━━━━━━━━" at={{row:tab.row + 1,column:tab.column}} />
          <Terminal.WaitForText text="↓ more" present={false} />
          <Terminal.Screenshot name={"selected-" + size.join("x")} />
          <Terminal.Key key="Escape" />
          <Terminal.WaitForText text="Refresh" present={false} />
          <Terminal.Click at={open} />
          <Terminal.WaitForText text="Balanced" />
          <Each in={Array.from(command)} let="letter">
            <Terminal.Key key="Backspace" />
          </Each>
          <Terminal.WaitForText text="Balanced" present={false} />
          <Terminal.WaitForText text="Apply" />
          <Terminal.WaitForText text="Model" bold={true} />
          <Terminal.WaitForText text="Effort" bold={true} />
          <Terminal.WaitForText text="Refresh" at={refresh} />
          <Terminal.Screenshot name={"empty-" + size.join("x")} />
          <Terminal.Type text="other" />
          <Terminal.WaitForText text="Start new chat" />
          <Terminal.WaitForText text="This stops" present={false} />
          <Terminal.Screenshot name={"changed-" + size.join("x")} />
          <Terminal.WaitForText text="Close" as="close" />
          <Terminal.Click at={close} />
          <Terminal.WaitForText text="Refresh" present={false} />
          <Terminal.WaitForText text="kept" />
          <Repl.Focus.Message />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Stop Sidekick" as="stop" />
          <Terminal.Type text="Later parcel" />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="[U] Later parcel" as="queued" />
          <Terminal.Click at={open} />
          <Terminal.WaitForText text="Refresh" />
          <Terminal.WaitForText text="[U] Later parcel" at={queued} />
          <Terminal.WaitForText text="Stop Sidekick" at={stop} />
          <Terminal.WaitForText text="[stop]" present={false} />
          <Terminal.WaitForText text="━━━━━━━━" at={{row:tab.row + 1,column:tab.column}} />
          <Terminal.Screenshot name={"working-" + size.join("x")} />
          <If condition={size[0] === 72}>
            <Terminal.WaitForText text="↓ more" row={queued.row - 4} />
            <Terminal.WaitForText text="Plain" present={false} />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text="Apply" focused={true} />
            <Terminal.Scroll at={field} delta={5} />
            <Terminal.WaitForText text="Effort" />
            <Terminal.WaitForText text="Plain" />
            <Terminal.WaitForText text="↓ more" present={false} />
            <Terminal.WaitForText text="Refresh" row={queued.row - 3} />
            <Terminal.Screenshot name="end-72x20" />
            <Terminal.Scroll at={field} delta={-5} />
            <Terminal.Key key="Shift+Tab" />
            <Terminal.WaitForText text="↓ more" />
          </If>
          <Terminal.Type text="2" />
          <Terminal.WaitForText text="This stops what Sidekick is doing now." />
          <Terminal.WaitForText text="Effort" bold={true} />
          <Terminal.WaitForText text="[U] Later parcel" at={queued} />
          <Terminal.WaitForText text="━━━━━━━━" at={{row:tab.row + 1,column:tab.column}} />
          <Terminal.WaitForText text="↓ more" present={false} />
          <Terminal.Screenshot name={"busy-change-" + size.join("x")} />
          <Terminal.Click at={stop} />
          <Terminal.WaitForText text="Stop Sidekick" present={false} />
          <Terminal.WaitForText text="This stops" present={false} />
          <Terminal.WaitForText text="Start new chat" />
          <Terminal.WaitForText text="Start Sidekick" />
        </XMD.Repl>
        <File path="provider-mode">no-models</File>
        <XMD.Repl columns={size[0]} rows={size[1]} sidekick-agent={command} waitTimeout="7s">
          <Repl.Focus.Message />
          <Terminal.WaitForText text="peer.cjs" as="button" />
          <Terminal.Click at={button} />
          <Terminal.WaitForText text="Refresh" row={button.row - 2} />
          <Terminal.WaitForText text="Reading what" present={false} />
          <Terminal.WaitForText text="○ Balanced" present={false} />
          <Terminal.WaitForText text="Effort" />
          <Terminal.Screenshot name={"unchanged-" + size.join("x")} />
        </XMD.Repl>
      </XMD.Build>
    </TempDir>
  </Test>
</Each>
