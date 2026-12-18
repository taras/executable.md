<WhenPrompt template="{?context}Initialize this Sidekick for an ACP attachment.{?rest}" />

<Let as="ready" select="code">
  ```xmd
  <Output>Fixture ready.</Output>
  ```
</Let>
{ready}

<WhenPrompt template={"{?context}The person says:\n\nSuggest an answer for this field.\nReturn only the wording in Output.\nWhich empty-cart message should I use?\nField: headline"} />

<Let as="headlineSuggestion" select="code">
  ```xmd
  <Output>Your cart is empty.</Output>
  ```
</Let>
{headlineSuggestion}

<WhenPrompt template={"{?context}The person says:\n\nSuggest an answer for this field.\nReturn only the wording in Output.\nWhich empty-cart message should I use?\nField: buttonLabel"} />

<Let as="buttonSuggestion" select="code">
  ```xmd
  <Output>Continue shopping</Output>
  ```
</Let>
{buttonSuggestion}

<WhenPrompt template={"{?context}The person says:\n\nChoose the answer for this field once.\nReturn only the wording in Output.\nWhich empty-cart message should I use?\nField: buttonLabel"} />

<Let as="buttonDecision" select="code">
  ```xmd
  <Output>Browse the shop</Output>
  ```
</Let>
{buttonDecision}
