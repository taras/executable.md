<WhenPrompt template="{?context}Initialize this Sidekick for an ACP attachment.{?rest}" />

<Let as="ready" select="code">
```xmd
<Output>Scripted Sidekick ready.</Output>
```
</Let>
{ready}

<WhenPrompt template={"{?context}The person says:\n\nKeep the loading code private."} />

<Let as="reply" select="code">
```xmd
<Output>Private loading code confirmed.</Output>
```
</Let>
{reply}

