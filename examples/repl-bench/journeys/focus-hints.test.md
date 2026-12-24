# REPL focus hints

Run this acceptance document with the REPL Bench plugin. Each number belongs to an area divider. A shortcut leaves both drafts available.

<Test name="wide focus hints preserve drafts and clear on a jump or Escape" timeout="30s">
  <Terminal columns={160} rows={36}>
    <XMD.Repl>
      <Terminal.Type text="unsent-message" />
      <Terminal.Region name="sidekick-composer">
        <Terminal.WaitForText text="unsent-message" />
      </Terminal.Region>

      <Repl.Focus.Draft />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="New round draft" bold={true} />
      <Terminal.Type text="unsent-entry" />
      <Terminal.WaitForText text="unsent-entry" />
      <Repl.Focus.Message />

      <Terminal.Key key="Ctrl+G" />
      <Terminal.WaitForText text="1–6 move focus" row={0} />
      <Each in={[1, 4, 5, 6]} let="key">
        <Terminal.WaitForText text={" " + key + " "} bold={true} />
      </Each>
      <Terminal.Screenshot name="wide-hints" />

      <Terminal.Key key="9" />
      <Terminal.WaitForText text="1–6 move focus" row={0} />
      <Terminal.Key key="5" />
      <Terminal.WaitForText text="New round draft" focused={true} />
      <Terminal.WaitForText text="1–6 move focus" present={false} />
      <Terminal.WaitForText text="unsent-entry" />

      <Repl.Focus.Message />
      <Terminal.Key key="Ctrl+G" />
      <Terminal.WaitForText text=" 1 " bold={true} />
      <Terminal.Key key="Escape" />
      <Terminal.WaitForText text=" 1 " present={false} />
      <Terminal.Type text="-kept" />
      <Terminal.Region name="sidekick-composer">
        <Terminal.WaitForText text="unsent-message-kept" />
      </Terminal.Region>

      <Terminal.Key key="Ctrl+G" />
      <Terminal.WaitForText text=" 1 " bold={true} />
      <Terminal.Key key="Ctrl+G" />
      <Terminal.WaitForText text=" 1 " present={false} />
    </XMD.Repl>
  </Terminal>
</Test>

<Test name="narrow focus hints reveal Sessions and return to the Sidekick composer" timeout="30s">
  <Terminal columns={72} rows={20}>
    <XMD.Repl>
      <Terminal.Type text="narrow-message" />
      <Terminal.Region name="sidekick-composer">
        <Terminal.WaitForText text="narrow-message" />
      </Terminal.Region>

      <Terminal.Key key="Ctrl+G" />
      <Terminal.WaitForText text=" 1 " bold={true} />
      <Terminal.WaitForText text=" 4 " row={1} bold={true} />
      <Terminal.WaitForText text=" 5 " row={1} bold={true} />
      <Terminal.Screenshot name="narrow-hints" />
      <Terminal.Key key="4" />
      <Terminal.WaitForText text="Sessions" bold={true} row={0} />
      <Terminal.WaitForText text=" 4 " row={1} bold={true} present={false} />
      <Terminal.Screenshot name="narrow-sessions" />

      <Terminal.Key key="Ctrl+G" />
      <Terminal.WaitForText text=" 1 " row={1} bold={true} />
      <Terminal.Key key="1" />
      <Terminal.Type text="-kept" />
      <Terminal.Region name="sidekick-composer">
        <Terminal.WaitForText text="narrow-message-kept" />
      </Terminal.Region>
    </XMD.Repl>
  </Terminal>
</Test>

<Test name="a drawer owns focus and Escape while shortcuts are unavailable" timeout="30s">
  <Terminal columns={72} rows={20}>
    <XMD.Repl>
      <Repl.Focus.SelectedWork />
      <Terminal.WaitForText text="No Round yet" focused={true} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="No Round yet" focused={true} />
      <Terminal.WaitForText text="[close]" present={false} />

      <Repl.Focus.Message />
      <Terminal.WaitForText text="codex" as="configure" />
      <Terminal.Click at={configure} />
      <Terminal.WaitForText text="Refresh" />
      <Terminal.Key key="Ctrl+G" />
      <Terminal.WaitForText text=" 1 " present={false} />
      <Terminal.Key key="1" />
      <Terminal.WaitForText text="Refresh" />
      <Terminal.Key key="Ctrl+G" />
      <Terminal.Key key="Escape" />
      <Terminal.WaitForText text="Refresh" present={false} />
    </XMD.Repl>
  </Terminal>
</Test>
