---
props:
  type: object
  properties:
    path: { type: string, minLength: 1 }
    lines: { type: string, minLength: 1 }
    selection: { type: string }
    instruction: { type: string, minLength: 1 }
  required: [path, lines, selection, instruction]
  additionalProperties: false
returns:
  type: string
---
<Let as="attempt" value={0} />

<Loop max={3}>
  <Let as="attempt" value={attempt + 1} />

  <Sidekick.Prompt as="reply">
    <If condition={attempt === 1}>
      Edit <Sidekick.Text value={props.path} /> (<Sidekick.Text value={props.lines} />).

      Selection:
      <Sidekick.Text value={props.selection} line />

      Instruction:
      <Sidekick.Text value={props.instruction} line />
      <Else>
        The previous reply did not match the required JSON format. Resend the edit.
      </Else>
    </If>

    Reply with one JSON object, `{"replacement":"..."}`. Use an empty replacement string to delete the selection.
  </Sidekick.Prompt>

  <SafeParse as="edit" schema={{
    type: "object",
    properties: {replacement: {type: "string"}},
    required: ["replacement"],
    additionalProperties: false
  }}>{reply}</SafeParse>
  <If condition={edit.ok}>
    <Break />
  </If>
</Loop>

<If condition={!edit.ok}>
  <Fail message="Sidekick did not return a valid replacement after three attempts." />
</If>

<Return value={edit.value.replacement} />
