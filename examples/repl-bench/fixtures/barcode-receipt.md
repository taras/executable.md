<WhenPrompt template="{?context}Initialize this Sidekick for an ACP attachment.{?rest}" />
<Let as="ready" select="code">
```xmd
<Output>Ready.</Output>
```
</Let>
{ready}

<WhenPrompt template="{?context}Read the barcode." />
<Let as="read" select="code">
```xmd
<REPL.File.Read request={{"path":"barcode.txt","lines":"1"}} />
```
</Let>
{read}

<WhenPrompt template="{?packet}" />
<Let as="done" select="code">
```xmd
<Output>Barcode checked.</Output>
```
</Let>
{done}
