<WhenPrompt template="{?context}Initialize this Sidekick for an ACP attachment.{?rest}" />
<Let as="ready" select="code">
```xmd
<Output>Parcel list ready.


</Output>
```
</Let>
{ready}

<WhenPrompt template="{?context}Check the parcel." />
<Let as="check" select="code">
```xmd
<Output>Checking the parcel.

Reading its label.


</Output>
<REPL.Bindings />
```
</Let>
{check}

<WhenPrompt template="{?feedback}" />
<Let as="read" select="code">
```xmd
<REPL.Environment />
```
</Let>
{read}

<WhenPrompt template="{?result}" />
<Let as="done" select="code">
```xmd
<Output>Label checked.</Output>
```
</Let>
{done}

<WhenPrompt template="{?context}Pack the parcel." />
<Let as="pack" select="code">
````xmd
<Output>Packing the parcel.</Output>
<REPL.EntryInput>Small parcel.</REPL.EntryInput>
<REPL.Submit />
<REPL.EntryInput>
Parcel contents 界界界界界界界界界界界界界界界界界界界界界界界界界界界界界界界界。

Retain this packing slip.
</REPL.EntryInput>
<REPL.Submit />
````
</Let>
{pack}

<WhenPrompt template="{?receipts}" />
<Let as="packed" select="code">
```xmd
<Output>Parcel packed.</Output>
```
</Let>
{packed}
