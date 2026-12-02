<WhenPrompt template="{?context}Initialize this Sidekick for an ACP attachment.{?rest}" />

<Let as="ready" select="code">
  ```xmd
  <Output>Conversation fixture ready.</Output>
  ```
</Let>
{ready}

<WhenPrompt template={"{?context}The person says:\n\nFirst question."} />

<Let as="earlier" select="code">
  ```xmd
  <Output>Earlier reply</Output>
  ```
</Let>
{earlier}

<WhenPrompt template={"{?context}The person says:\n\nReview this now."} />

<Let as="held" select="code">
  ```xmd
  <Output>Checking now</Output>
  <ReviewHold />
  ```
</Let>
{held}
