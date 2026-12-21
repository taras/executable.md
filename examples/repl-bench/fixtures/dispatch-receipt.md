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
  <Let as="manifest">
  # Dispatch checklist

  Bay A accepts blue ribbons.
  Bay B accepts green ribbons.
  Record the first label.
  Record the second label.
  Confirm the depot address.
  Weigh both parcels.
  Match the carrier labels.
  Confirm the courier booking.
  Seal both cartons.
  Sign the collection slip.
  </Let>
  <Let as="entry" select="code">
  ```xmd
  <Output>Dispatch receipt: two parcels ready.</Output>
  ```
  </Let>
  <REPL.EntryInput>{entry}</REPL.EntryInput>
  <REPL.Submit />
  <REPL.Entry.Output entry={12} />
  ````
</Let>
{submit}

<WhenPrompt template={"{?before}## REPL.Submit\n\nEntry entry-12 completed.{?receipt}## REPL.Entry.Output\n\n```json\n{\n  \"entry\": 12,\n  \"status\": \"completed\",\n  \"text\": \"Dispatch receipt: two parcels ready.\"{?after}"} />

<Let as="done" select="code">
  ```xmd
  <Output>Dispatch complete.</Output>
  ```
</Let>
{done}
