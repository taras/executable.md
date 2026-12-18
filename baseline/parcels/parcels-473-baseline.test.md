<Test name="Browse the two depot manifests across Rounds 473–479" timeout="240s">
  <XMD.Build checkout="/private/tmp/ready-1744" expectedRevision="c688c7366f32bbb1d6374d023a23d4ff7bc7a019">
    <TempDir>
      <Terminal columns={160} rows={36}>
        <XMD.Repl sidekick-agent={"/private/tmp/ready-1744/.bench/parcel-private.md"} expectExit={true} as="seed">
          <XMD.Repl.SidekickPrompt text="Keep the loading code private." />
          <Terminal.WaitForText text="Private loading code confirmed." />
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>
        <Let as="home" value={seed.resume.home} />
        <Let as="location" value={seed.location} />

        ```sh exec
        deno run --allow-all --node-modules-dir=manual --cached-only --frozen --config "/private/tmp/ready-1744/deno.json" "/private/tmp/ready-1744/examples/repl-bench/fixtures/seed-history.ts" "{home}" "{location}" 472
        ```

        <XMD.Repl resume={seed.resume} plugins={["/private/tmp/ready-1744/.bench/parcel-provider.ts"]} waitTimeout="20s">
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={"<AgentProvider name=\"north\" defaultAgent=\"Codex\"><Session name=\"route review\"><Prompt text=\"north Count the northbound parcels. Use the dispatch copy.\" /></Session></AgentProvider>\n<AgentProvider name=\"proof\" defaultAgent=\"Claude\"><Session name=\"label proof\"><Prompt text=\"proof Count the northbound parcels. Use the depot copy.\" /></Session></AgentProvider>\n<Output>\n# North manifest\n\nSix blue cartons are ready.\n</Output>"} />
          <Terminal.WaitForText text="Submit" as="submit1" />
          <Terminal.Click at={submit1} />
          <Terminal.WaitForText text="Ready for Round 474" />
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={"<AgentProvider name=\"south\" defaultAgent=\"Codex\"><Session name=\"route review\"><Prompt text=\"south Read the south manifest. Use the dispatch copy.\" /></Session></AgentProvider>\n<AgentProvider name=\"copy\" defaultAgent=\"Claude\"><Session name=\"copy edit\"><Prompt text=\"copy Read the south manifest. Use the depot copy.\" /></Session></AgentProvider>\n<Output>\n# South manifest\n\nFour green cartons are ready.\n</Output>"} />
          <Terminal.WaitForText text="Submit" as="submit2" />
          <Terminal.Click at={submit2} />
          <Terminal.WaitForText text="Ready for Round 475" />
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={"<AgentProvider name=\"north\" defaultAgent=\"Codex\"><Session name=\"route review\"><Prompt text=\"north Compare the two dispatch labels. Use the dispatch copy.\" /></Session></AgentProvider>\n<AgentProvider name=\"south\" defaultAgent=\"Codex\"><Session name=\"route review\"><Prompt text=\"south Compare the two dispatch labels. Use the depot copy.\" /></Session></AgentProvider>\n<AgentProvider name=\"proof\" defaultAgent=\"Claude\"><Session name=\"label proof\"><Prompt text=\"proof Compare the two dispatch labels. Use the archive copy.\" /></Session></AgentProvider>\n<Output>\n# Label comparison\n\nBoth depots use the same paper stock.\n</Output>"} />
          <Terminal.WaitForText text="Submit" as="submit3" />
          <Terminal.Click at={submit3} />
          <Terminal.WaitForText text="Ready for Round 476" />
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={"<AgentProvider name=\"proof\" defaultAgent=\"Claude\"><Session name=\"label proof\"><Prompt text=\"proof Read the dock roster. Use the dispatch copy.\" /></Session></AgentProvider>\n<AgentProvider name=\"copy\" defaultAgent=\"Claude\"><Session name=\"copy edit\"><Prompt text=\"copy Read the dock roster. Use the depot copy.\" /></Session></AgentProvider>\n<AgentProvider name=\"unnamed\" defaultAgent=\"Codex\"><Session><Prompt text=\"unnamed Read the dock roster. Use the archive copy.\" /></Session></AgentProvider>\n<Output>\n# Dock roster\n\nThe loading crew is assigned.\n</Output>"} />
          <Terminal.WaitForText text="Submit" as="submit4" />
          <Terminal.Click at={submit4} />
          <Terminal.WaitForText text="Ready for Round 477" />
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={"<AgentProvider name=\"north\" defaultAgent=\"Codex\"><Session name=\"route review\"><Prompt text=\"north Verify the damaged barcode. Use the dispatch copy.\" /></Session></AgentProvider>\n<AgentProvider name=\"proof\" defaultAgent=\"Claude\"><Session name=\"label proof\"><Prompt text=\"proof Verify the damaged barcode. Use the depot copy.\" /></Session></AgentProvider>\n<Output>\n# Barcode check\n\nBarcode reader unavailable.\n</Output>\n<Fail message=\"Barcode reader unavailable.\" />"} />
          <Terminal.WaitForText text="Submit" as="submit5" />
          <Terminal.Click at={submit5} />
          <Terminal.WaitForText text="Ready for Round 478" />
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={"<AgentProvider name=\"south\" defaultAgent=\"Codex\"><Session name=\"route review\"><Prompt text=\"south Confirm the pickup window. Use the dispatch copy.\" /></Session></AgentProvider>\n<AgentProvider name=\"copy\" defaultAgent=\"Claude\"><Session name=\"copy edit\"><Prompt text=\"copy Confirm the pickup window. Use the depot copy.\" /></Session></AgentProvider>\n<Output>\n# Pickup window\n\nPickup check interrupted.\n</Output>\n<Sleep duration=\"1m\" />"} />
          <Terminal.WaitForText text="Submit" as="submit6" />
          <Terminal.Click at={submit6} />
          <Terminal.WaitForText text="Pickup check interrupted." />
          <Terminal.WaitForText text="ACTIVE" />
          <Terminal.WaitForText text="Stop" row={34} as="stop" />
          <Terminal.Click at={stop} />
          <Terminal.WaitForText text="478 -" row={35} />
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={"<AgentProvider name=\"north\" defaultAgent=\"Codex\"><Session name=\"route review\"><Prompt text=\"north Prepare the final dispatch receipt. Use the dispatch copy.\" /></Session></AgentProvider>\n<AgentProvider name=\"proof\" defaultAgent=\"Claude\"><Session name=\"label proof\"><Prompt text=\"proof Prepare the final dispatch receipt. Use the depot copy.\" /></Session></AgentProvider>\n<AgentProvider name=\"copy\" defaultAgent=\"Claude\"><Session name=\"copy edit\"><Prompt text=\"copy Prepare the final dispatch receipt. Use the archive copy.\" /></Session></AgentProvider>\n<Output>\n# Dispatch receipt\n\nDispatch receipt signed.\n</Output>"} />
          <Terminal.WaitForText text="Submit" as="submit7" />
          <Terminal.Click at={submit7} />
          <Terminal.WaitForText text="Ready for Round 480" />
          <Terminal.Screenshot name="parcel-wide" format="png" />
          <Terminal.Resize columns={72} rows={20} />
          <Terminal.WaitForText text="Sessions" row={1} as="sessions" />
          <Terminal.Click at={sessions} />
          <Terminal.WaitForText text="north " />
          <Terminal.Screenshot name="parcel-compact" format="png" />
        </XMD.Repl>
      </Terminal>
    </TempDir>
  </XMD.Build>
</Test>
