---
required: [input]
props:
  input:
    type: string
returns:
  type: string
---

<Elicit as="answer"><Form.Input name="value" label="Value" required />{props.input}</Elicit>
<Return value={answer.value} />
