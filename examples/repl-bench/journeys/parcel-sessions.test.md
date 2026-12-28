<Test name="Browse the two depot manifests across Rounds 473–479" timeout="240s">
  <Cwd as="checkout" />
  <XMD.Build checkout={checkout}>
    <TempDir>
      <Terminal columns={160} rows={36}>
        <XMD.Repl sidekick-agent={checkout+"/examples/repl-bench/fixtures/parcel-private.md"} expectExit={true} as="seed">
          <XMD.Repl.SidekickPrompt text="Keep the loading code private." />
          <Terminal.WaitForText text="Private loading code confirmed." />
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>
        <Let as="home" value={seed.resume.home} />
        <Let as="location" value={seed.location} />

        ```sh exec
        deno run --allow-all --node-modules-dir=manual --cached-only --frozen --config "{checkout}/deno.json" "{checkout}/examples/repl-bench/fixtures/seed-history.ts" "{home}" "{location}" 472
        ```

        <XMD.Repl resume={seed.resume} plugins={[checkout+"/examples/repl-bench/fixtures/parcel-provider.ts"]} waitTimeout="20s">
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={"<AgentProvider name=\"north\" defaultAgent=\"Codex\"><Session name=\"route review\"><Prompt text=\"north Count the northbound parcels. Use the dispatch copy.\" /></Session></AgentProvider>\n<AgentProvider name=\"proof\" defaultAgent=\"Claude\"><Session name=\"label proof\"><Prompt text=\"proof Count the northbound parcels. Use the depot copy.\" /></Session></AgentProvider>\n<Output>\n# North manifest\n\nSix blue cartons are ready.\n</Output>"} />
          <Terminal.WaitForText text="Submit" as="submit1" />
          <Terminal.Click at={submit1} />
          <Terminal.WaitForText text="473 ✓" />
          <Terminal.WaitForText text="XMD REPL    ←  →" row={0} endOfLine={true} />
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={"<AgentProvider name=\"south\" defaultAgent=\"Codex\"><Session name=\"route review\"><Prompt text=\"south Read the south manifest. Use the dispatch copy.\" /></Session></AgentProvider>\n<AgentProvider name=\"copy\" defaultAgent=\"Claude\"><Session name=\"copy edit\"><Prompt text=\"copy Read the south manifest. Use the depot copy.\" /></Session></AgentProvider>\n<Output>\n# South manifest\n\nFour green cartons are ready.\n</Output>"} />
          <Terminal.WaitForText text="Submit" as="submit2" />
          <Terminal.Click at={submit2} />
          <Terminal.WaitForText text="474 ✓" />
          <Terminal.WaitForText text="XMD REPL    ←  →" row={0} endOfLine={true} />
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={"<AgentProvider name=\"north\" defaultAgent=\"Codex\"><Session name=\"route review\"><Prompt text=\"north Compare the two dispatch labels. Use the dispatch copy.\" /></Session></AgentProvider>\n<AgentProvider name=\"south\" defaultAgent=\"Codex\"><Session name=\"route review\"><Prompt text=\"south Compare the two dispatch labels. Use the depot copy.\" /></Session></AgentProvider>\n<AgentProvider name=\"proof\" defaultAgent=\"Claude\"><Session name=\"label proof\"><Prompt text=\"proof Compare the two dispatch labels. Use the archive copy.\" /></Session></AgentProvider>\n<Output>\n# Label comparison\n\nBoth depots use the same paper stock.\n</Output>"} />
          <Terminal.WaitForText text="Submit" as="submit3" />
          <Terminal.Click at={submit3} />
          <Terminal.WaitForText text="475 ✓" />
          <Terminal.WaitForText text="XMD REPL    ←  →" row={0} endOfLine={true} />
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={"<AgentProvider name=\"proof\" defaultAgent=\"Claude\"><Session name=\"label proof\"><Prompt text=\"proof Read the dock roster. Use the dispatch copy.\" /></Session></AgentProvider>\n<AgentProvider name=\"copy\" defaultAgent=\"Claude\"><Session name=\"copy edit\"><Prompt text=\"copy Read the dock roster. Use the depot copy.\" /></Session></AgentProvider>\n<AgentProvider name=\"unnamed\" defaultAgent=\"Codex\"><Session><Prompt text=\"unnamed Read the dock roster. Use the archive copy.\" /></Session></AgentProvider>\n<Output>\n# Dock roster\n\nThe loading crew is assigned.\n</Output>"} />
          <Terminal.WaitForText text="Submit" as="submit4" />
          <Terminal.Click at={submit4} />
          <Terminal.WaitForText text="476 ✓" />
          <Terminal.WaitForText text="XMD REPL    ←  →" row={0} endOfLine={true} />
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={"<AgentProvider name=\"north\" defaultAgent=\"Codex\"><Session name=\"route review\"><Prompt text=\"north Verify the damaged barcode. Use the dispatch copy.\" /></Session></AgentProvider>\n<AgentProvider name=\"proof\" defaultAgent=\"Claude\"><Session name=\"label proof\"><Prompt text=\"proof Verify the damaged barcode. Use the depot copy.\" /></Session></AgentProvider>\n<Output>\n# Barcode check\n\nBarcode reader unavailable.\n</Output>\n<Fail message=\"Barcode reader unavailable.\" />"} />
          <Terminal.WaitForText text="Submit" as="submit5" />
          <Terminal.Click at={submit5} />
          <Terminal.WaitForText text="477 ×" />
          <Terminal.WaitForText text="XMD REPL    ←  →" row={0} endOfLine={true} />
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={"<AgentProvider name=\"south\" defaultAgent=\"Codex\"><Session name=\"route review\"><Prompt text=\"south Confirm the pickup window. Use the dispatch copy.\" /></Session></AgentProvider>\n<AgentProvider name=\"copy\" defaultAgent=\"Claude\"><Session name=\"copy edit\"><Prompt text=\"copy Confirm the pickup window. Use the depot copy.\" /></Session></AgentProvider>\n<Output>\n# Pickup window\n\nPickup check interrupted.\n</Output>\n<Sleep duration=\"1m\" />"} />
          <Terminal.WaitForText text="Submit" as="submit6" />
          <Terminal.Click at={submit6} />
          <Terminal.WaitForText text="Pickup check interrupted." />
          <Terminal.WaitForText text="› Sleep" row={2} />
          <Terminal.WaitForText text="Stop" row={33} as="stop" />
          <Terminal.Click at={stop} />
          <Terminal.WaitForText text="478 -" row={35} />
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={"<AgentProvider name=\"north\" defaultAgent=\"Codex\"><Session name=\"route review\"><Prompt text=\"north Prepare the final dispatch receipt. Use the dispatch copy.\" /></Session></AgentProvider>\n<AgentProvider name=\"proof\" defaultAgent=\"Claude\"><Session name=\"label proof\"><Prompt text=\"proof Prepare the final dispatch receipt. Use the depot copy.\" /></Session></AgentProvider>\n<AgentProvider name=\"copy\" defaultAgent=\"Claude\"><Session name=\"copy edit\"><Prompt text=\"copy Prepare the final dispatch receipt. Use the archive copy.\" /></Session></AgentProvider>\n<Output>\n# Dispatch receipt\n\nDispatch receipt signed.\n</Output>"} />
          <Terminal.WaitForText text="Submit" as="submit7" />
          <Terminal.Click at={submit7} />
          <Terminal.WaitForText text="479 ✓" />
          <Terminal.WaitForText text="XMD REPL    ←  →" row={0} endOfLine={true} />
          <Terminal.WaitForText text="Sessions" row={2} as="wideSessions" />
          <Terminal.Click at={wideSessions} />
          <Terminal.WaitForText text="Claude · label proof" />
          <Terminal.WaitForText text="475" column={3} as="group" />
          <Terminal.WaitForText text="Codex · route review" row={group.row+1} />
          <Terminal.WaitForText text="Codex · route review" row={group.row+2} as="south" />
          <Terminal.WaitForText text="Claude · label proof" row={group.row+3} />
          <Terminal.WaitForText text="Unnamed session" />
          <Terminal.Screenshot name="parcel-wide" />
          <Terminal.Click at={south} />
          <Terminal.WaitForText text="Clear" />
          <Terminal.WaitForText text="south Read the south" />
          <Terminal.Region name="transcript">
            <Terminal.WaitForText text="north Count" present={false} />
          </Terminal.Region>
          <Terminal.WaitForText text="Private loading code confirmed." as="privateReply" />
          <AssertEquals actual={privateReply.column > 90} expected={true} />
          <Terminal.WaitForText text="473" column={3} as="emptyRound" />
          <Terminal.Click at={emptyRound} />
          <Terminal.WaitForText text="Six blue cartons are ready." />
          <Terminal.WaitForText text="Clear" as="clear" />
          <Terminal.Click at={clear} />
          <Terminal.WaitForText text="479" column={3} />
          <Terminal.WaitForText text="north Prepare the final" />
          <Terminal.Region name="transcript">
            <Terminal.WaitForText text="north Count" present={false} />
          </Terminal.Region>
          <Terminal.Resize columns={72} rows={20} />
          <Terminal.WaitForText text="Sessions" row={0} as="sessions" />
          <Terminal.Click at={sessions} />
          <Terminal.WaitForText text="479" column={3} />
          <Terminal.WaitForText text="north Prepare the final" />
          <Terminal.WaitForText text="Private loading code confirmed." present={false} />
          <Terminal.Screenshot name="parcel-compact" />
        </XMD.Repl>
      </Terminal>
    </TempDir>
  </XMD.Build>
</Test>
