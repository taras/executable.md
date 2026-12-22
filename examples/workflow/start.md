---
props:
  id:
    type: string
    default: announcement
  product:
    type: string
    default: Executable Markdown
---

# Start a retained run

<Workflow.Start definition="examples/workflow/announcement.md" id={props.id} props={{ product: props.product }} json as="run" />

The run {run.runId} is {run.status}. Answer the suspension {run.suspensionId} to continue it.

{run.output}
