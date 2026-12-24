<WhenPrompt template="{?context}Initialize this Sidekick for an ACP attachment.{?rest}" />

<Let as="ready" select="code">
```xmd
<Output>Parcel desk ready.</Output>
```
</Let>
{ready}

<WhenPrompt template={"{?context}The person says:\n\nShip the parcel."} />

<Let as="ship" select="code">
`````xmd
<Let as="entry" select="code">
````xmd
```sh exec
while [ ! -f shipped ]; do sleep 0.05; done
printf '%s\n' 'Parcel shipped'
```
````
</Let>
<REPL.EntryInput>{entry}</REPL.EntryInput>
<REPL.Submit />
`````
</Let>
{ship}

<WhenPrompt template="{?before}## REPL.Submit{?rest}" />

<Let as="noted" select="code">
```xmd
<Output>The parcel left.</Output>
```
</Let>
{noted}

<WhenPrompt template={"{?context}The person says:\n\nCheck the label."} />

<Let as="check" select="code">
`````xmd
<Let as="entry" select="code">
````xmd
```sh exec
while [ ! -f checked ]; do sleep 0.05; done
printf '%s\n' 'No label found' >&2
exit 3
```
````
</Let>
<REPL.EntryInput>{entry}</REPL.EntryInput>
<REPL.Submit />
`````
</Let>
{check}

<WhenPrompt template="{?before}## REPL.Submit{?rest}" />

<Let as="missing" select="code">
```xmd
<Output>The label is missing.</Output>
```
</Let>
{missing}
