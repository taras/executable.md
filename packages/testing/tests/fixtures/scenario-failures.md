<Scenario title="Partial implementation">
  <Given description="This setup would fail if executed.">
    <Fail message="PARTIAL BODY RAN" />
  </Given>
  <When description="Act." />
  <Then description="First outcome.">   </Then>
  <Then description="Second outcome.">Prose alone.</Then>
</Scenario>

<Scenario title="Real assertion failure">
  <Given description="Start at zero."><Let as="count" value={0} /></Given>
  <When description="Increment."><Let as="total" value={count + 1} /></When>
  <Then description="The total is one."><AssertEquals actual={total} expected={1} /></Then>
  <Then description="Deliberately expect two."><AssertEquals actual={total} expected={2} /></Then>
</Scenario>

<Scenario title="Only the second outcome is missing">
  <Given description="Start at zero."><Let as="count" value={0} /></Given>
  <When description="Increment."><Let as="total" value={count + 1} /></When>
  <Then description="An implementation that must be skipped."><Fail message="FIRST THEN RAN" /></Then>
  <Then description="The second outcome." />
</Scenario>

<Test name="ordinary sibling"><Assert expr={true} /></Test>
