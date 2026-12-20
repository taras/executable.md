<WhenPrompt template="{?context}Initialize this Sidekick for an ACP attachment.{?rest}" />

<Let as="ready" select="code">
```xmd
<Output>Parcel Sidekick ready.</Output>
```
</Let>
{ready}

<WhenPrompt template={"{?context}The person says:\n\nPrivate dispatch note."} />

<Let as="reply" select="code">
```xmd
<Output>Private sidekick reply stays outside the Round timeline.</Output>
```
</Let>
{reply}
