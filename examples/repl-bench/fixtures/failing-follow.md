<WhenPrompt template="{?context}Initialize this Sidekick for an ACP attachment.{?rest}" />

<Let as="ready" select="code">
```xmd
<Output>Parcel review ready.</Output>
```
</Let>
{ready}

<WhenPrompt template={"{?context}The person says:\n\nCheck the parcel."} />

<Let as="submit" select="code">
`````xmd
<Let as="entry" select="code">
````xmd
```sh exec
printf '%s\n' 'Parcel gate held'
while [ ! -f release-parcel ]; do sleep 0.05; done
printf '%s\n' 'Parcel checked'
```
````
</Let>
<REPL.EntryInput>{entry}</REPL.EntryInput>
<REPL.Submit />
`````
</Let>
{submit}

<WhenPrompt template="{?before}## REPL.Submit{?rest}" />
<MissingParcelFeedback />
