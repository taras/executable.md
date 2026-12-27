---
props:
  type: object
  properties:
    path: { type: string, minLength: 1 }
    lines: { type: string, minLength: 1 }
    selection: { type: string }
    instruction: { type: string, minLength: 1 }
    replacementInfo: { type: string, minLength: 1 }
    replyFence: { type: string, minLength: 4 }
  required: [path, lines, selection, instruction, replacementInfo, replyFence]
  additionalProperties: false
---
<Let as="path" value={props.path} />
<Let as="lines" value={props.lines} />
<Let as="instruction" value={props.instruction} />
<Let as="replacementInfo" value={props.replacementInfo} />
<Let as="replyFence" value={props.replyFence} />
<Let as="editorTag" value="<Editor" />
<Let as="outputOpen" value="<Output>" />
<Let as="outputClose" value="</Output>" />
<Output>
  Selected passage in {path} ({lines}):
  <CodeBlock value={props.selection} language="text" />
  Instruction: {instruction}
  Do not patch {path} directly with paired {editorTag}>; the editor applies your replacement to the selected passage. You may read surrounding context first with {editorTag} path=<Json value={props.path} /> /> or other read controls if needed.
  In your final reply:
  - Put only a brief summary naming the changed lines inside {outputOpen}...{outputClose}, without repeating the replacement text.
  - Put the exact literal replacement text outside {outputOpen} in a single passive fenced block at column 0 labeled `{replacementInfo}` (with no `exec` or `eval` modifier), using a fence longer than any backtick run inside the replacement (for example `{replyFence}{replacementInfo}`).
  - Keep leading/trailing spaces exact. An empty block deletes the passage; add one blank line before the closing fence when the replacement ends with a newline.</Output>
