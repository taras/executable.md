<Each in={[[160,36],[120,30],[72,20]]} let="size">
  <Test name={"Action refusals stay beside their controls at " + size.join("x")} timeout="90s">
    <XMD.Repl columns={size[0]} rows={size[1]} waitTimeout="8s">
      <Repl.Focus.Message />
      <Terminal.Type text="   " />
      <Terminal.WaitForText text="Send" endOfLine={true} as="send" />
      <Terminal.WaitForText text="─────" row={send.row-1} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="× A Sidekick dispatch" row={send.row-2} as="notice" />
      <Terminal.WaitForText text="Send" at={send} />
      <Terminal.WaitForText text="─────" row={send.row-1} />
      <Terminal.WaitForText text="Sidekick" row={2} />
      <Terminal.Screenshot name={"sidekick-refused-"+size.join("x")} />
      <If condition={size[0] === 72}>
        <Terminal.Click at={{row:0,column:51}} />
        <Terminal.WaitForText text="+ New Round" />
        <Terminal.WaitForText text="× A Sidekick" present={false} />
        <Terminal.Click at={{row:0,column:61}} />
        <Terminal.WaitForText text="× A Sidekick dispatch" at={notice} />
      </If>
      <Terminal.WaitForText text="Todo" row={2} as="todo" />
      <Terminal.Click at={todo} />
      <Terminal.WaitForText text="× A Sidekick" present={false} />
      <Terminal.WaitForText text="Sidekick" row={2} as="chat" />
      <Terminal.Click at={chat} />
      <Terminal.WaitForText text="× A Sidekick dispatch" at={notice} />
      <Repl.Focus.Message />
      <Terminal.Key key="Ctrl+C" />
      <Terminal.WaitForText text="× A Sidekick" present={false} />
      <Repl.Focus.Draft />
      <Terminal.Key key="Enter" />
      <Terminal.Type text={"<Nowhere />"} />
      <Terminal.WaitForText text="Submit" as="submit" />
      <Terminal.Click at={submit} />
      <Terminal.WaitForText text="× this entry cannot run here" row={submit.row-1} />
      <Terminal.WaitForText text="…" row={submit.row-1} />
      <Terminal.WaitForText text="Submit" at={submit} />
      <Terminal.WaitForText text="New round draft" row={2} />
      <Terminal.Screenshot name={"round-refused-"+size.join("x")} />
    </XMD.Repl>
  </Test>
</Each>
