<WhenPrompt template="{?context}Initialize this Sidekick for an ACP attachment.{?rest}" />

<Let as="ready" select="code">
  ```xmd
  <Output>Fixture ready.</Output>
  ```
</Let>
{ready}

<WhenPrompt template={"{?context}The person says:\n\nSuggest an answer for this field.\nReturn only the wording in Output.\nWhich empty-cart message should I use?\nField: headline"} />

<Let as="suggestion" select="code">
  ```xmd
  <Output>Your cart is empty.</Output>
  ```
</Let>
{suggestion}

<WhenPrompt template={"{?context}The person says:\n\nChoose the answer for this field once.\nReturn only the wording in Output.\nWhich empty-cart message should I use?\nField: headline"} />

<Let as="decision" select="code">
  ```xmd
  <Output>Your cart is empty. Add an item to get started.</Output>
  ```
</Let>
{decision}
