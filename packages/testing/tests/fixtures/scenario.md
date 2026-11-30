<Scenario title="Adding one increases the count">
  <Given description="The count starts at two.">
    <Let as="count" value={2} />
  </Given>
  <When description="Add one.">
    <Let as="total" value={count + 1} />
  </When>
  <Then description="The total is three.">
    <AssertEquals actual={total} expected={3} />
  </Then>
  <Then description="The starting count remains two.">
    <AssertEquals actual={count} expected={2} />
  </Then>
</Scenario>
