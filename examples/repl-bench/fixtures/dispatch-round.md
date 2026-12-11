<WhenPrompt template="{?context}Initialize this Sidekick for an ACP attachment.{?rest}" />

<Let as="ready" select="code">
  ```xmd
  <Output>Conversation fixture ready.</Output>
  ```
</Let>
{ready}

<WhenPrompt template={"{?context}The person says:\n\nDispatch the parcels."} />

<Let as="submit" select="code">
  ````xmd
  <Let as="entry" select="code">
  ```xmd
  <Output>Dispatch receipt: two parcels ready.</Output>
  ```
  </Let>
  <REPL.EntryInput>{entry}</REPL.EntryInput>
  <REPL.Submit />
  <REPL.Entry.Output entry={1} />
  ````
</Let>
{submit}

<WhenPrompt template={"{?before}## REPL.Submit\n\nEntry entry-1 completed.{?receipt}## REPL.Entry.Output\n\n```json\n{\n  \"entry\": 1,\n  \"status\": \"completed\",\n  \"text\": \"Dispatch receipt: two parcels ready.\"{?after}"} />

<Let as="done" select="code">
  ```xmd
  <Output>Dispatch complete.</Output>
  ```
</Let>
{done}
