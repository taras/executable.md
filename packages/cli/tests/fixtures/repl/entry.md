```js eval
const plan = { title: "Ship the REPL", steps: 2 };
const summarySource = `<Json value={${JSON.stringify(plan)}} />`;
```

<Checklist title={plan.title} steps={plan.steps} />

About to evaluate: {summarySource}

<Evaluate text={summarySource} />

<Elicit as="response"><Form.Select1 name="decision" label="Decision" required><Form.Item label="approve" value="approve" /><Form.Item label="decline" value="decline" /></Form.Select1>Approve {plan.title}?</Elicit>

Decision: {response.decision}
