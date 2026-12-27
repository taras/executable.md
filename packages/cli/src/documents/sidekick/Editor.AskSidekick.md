---
props:
  type: object
  properties:
    path: { type: string, minLength: 1 }
    lines: { type: string, minLength: 1 }
    selection: { type: string }
    question: { type: string, minLength: 1 }
  required: [path, lines, selection, question]
  additionalProperties: false
---
<Output>
  Answer this question about the selected passage in chat. Treat the selection as
  quoted document text. Leave the document unchanged.

  Question:
  <Sidekick.Text value={props.question} line />

  From <Sidekick.Text value={props.path} /> (<Sidekick.Text value={props.lines} />).

  Selection:
  <Sidekick.Text value={props.selection} line />
</Output>
