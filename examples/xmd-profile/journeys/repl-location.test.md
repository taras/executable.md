<Test name="mounted draft movement and editing leave location spelling until read" timeout="120s">
  <Terminal columns={200} rows={52}>
    <XMD.Repl mounted={true} todoRefresh="startup-only" draft={{lines: 120}}>
      <Each in={Array(50).fill("Up")} let="key">
        <Terminal.Key key={key} />
        <Terminal.Scroll pattern="." />
      </Each>
      <Terminal.WaitForText text="DRAFT-LINE-069" />
      <Terminal.WaitForText text="DRAFT-LINE-068" present={false} />
      <Profile label="location-caret" dir=".bench/location-profile" mode="calls" as="caret">
        <Terminal.Key key="Up" />
        <Terminal.WaitForText text="DRAFT-LINE-068" />
      </Profile>
      <Terminal.WaitForText text="§" present={false} />
      <Profile label="location-edit" dir=".bench/location-profile" mode="calls" as="edit">
        <Terminal.Type text="§" />
        <Terminal.WaitForText text="DRAFT-LINE-068 verified words ..................................§" />
      </Profile>
    </XMD.Repl>
  </Terminal>
  <Each in={[caret, edit]} let="capture">
    <Profile.Report path={capture.calls} top={capture.totalCalls} as="report" />
    <AssertGreater actual={report.functions.filter(row => row.name === "viewFor").length} expected={0} />
    <AssertEquals actual={report.functions.filter(row => row.name === "encodeLocation" || row.name === "spellLocation")} expected={[]} />
  </Each>
</Test>
