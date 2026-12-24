<Cwd as="checkout" />

<Each in={[[160,36],[120,30],[72,20]]} let="size">
  <Test name={"The Round draft's and the running Round's buttons keep their places at " + size.join("x")} timeout="90s">
    <Each in={[false,true]} let="plain">
      <TempDir>
        <Let as="shot" value={(plain ? "no-color-" : "") + size.join("x")} />
        <Let as="actions" value={size[1] - 3} />
        <XMD.Repl columns={size[0]} rows={size[1]} noColor={plain} waitTimeout="15s">
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={"\x60\x60\x60sh exec\nwhile [ ! -f loaded ]; do sleep 0.05; done\n\x60\x60\x60\n\nVan loaded."} />
          <Terminal.WaitForText text="Van loaded." />
          <Terminal.WaitForText text="Submit" as="first" />
          <Terminal.Click at={first} />
          <Terminal.WaitForText text="Stop" row={actions} as="stop" />
          <Terminal.WaitForText text="Pause" row={actions} as="pause" />
          <Terminal.Screenshot name={"running-" + shot} />

          {/* Nothing to format or submit yet */}
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="New round draft" focused={true} />
          <Terminal.WaitForText text="Discard" as="discard" />
          <Terminal.WaitForText text="Format" row={discard.row} as="format" />
          <Terminal.WaitForText text="Submit" row={discard.row} as="submit" />
          <Terminal.Screenshot name={"draft-empty-" + shot} />

          {/* A draft whose lines Format indents */}
          <Terminal.Type text={"<Van name=\"north\">\nCheck the tyres before loading.\n</Van>"} />
          <Terminal.WaitForText text="</Van>" />
          <Terminal.WaitForText text="Format" at={format} />
          <Terminal.WaitForText text="Submit" at={submit} />
          <Terminal.Screenshot name={"draft-written-" + shot} />
          <Terminal.Click at={format} />
          <Terminal.WaitForText text="Undo format" row={discard.row} as="undo" />
          <Terminal.Key key="Tab" />
          <Terminal.WaitForText text="Discard" at={discard} focused={true} />
          <Terminal.Key key="ArrowLeft" />
          <Terminal.WaitForText text="Undo format" at={undo} focused={true} bold={true} />
          <Terminal.Screenshot name={"undo-format-focused-" + shot} />

          {/* Each button in turn, with nothing moving as focus arrives */}
          <Each in={[["Discard",discard,"ArrowRight"],["Submit",submit,"Tab"],["Pause",pause,"ArrowRight"],["Stop",stop,"ArrowRight"]]} let="button">
            <Terminal.Key key={button[2]} />
            <Terminal.WaitForText text={button[0]} at={button[1]} focused={true} bold={true} />
            <Terminal.Screenshot name={button[0].toLowerCase() + "-focused-" + shot} />
          </Each>

          <Terminal.Key key="ArrowLeft" />
          <Terminal.WaitForText text="Pause" at={pause} focused={true} />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Pausing…" />
          <Repl.Focus.Draft />
          <Terminal.WaitForText text="New round draft" focused={true} />
          <Terminal.WaitForText text="Pause" at={pause} />
          <Terminal.Screenshot name={"pausing-" + shot} />
          <File path="loaded">yes</File>
          <Terminal.WaitForText text="Resume" row={actions} as="resume" />
          <Terminal.WaitForText text="Stop" at={stop} />
          <Terminal.Screenshot name={"paused-" + shot} />
          <Terminal.Click at={resume} />
          <Terminal.WaitForText text="Stop" present={false} />
          <Terminal.WaitForText text="</Van>" />
        </XMD.Repl>
      </TempDir>
    </Each>
  </Test>
</Each>
