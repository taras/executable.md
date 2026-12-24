<WhenPrompt template="{?context}Initialize this Sidekick for an ACP attachment.{?rest}" />

<Let as="ready" select="code">
  ```xmd
  <Output>Parcel log ready.</Output>
  ```
</Let>
{ready}

<WhenPrompt template={"{?context}The person says:\n\nRead the parcel code."} />

<Let as="code" select="code">
  ```xmd
  <Output>01234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789</Output>
  ```
</Let>
{code}
