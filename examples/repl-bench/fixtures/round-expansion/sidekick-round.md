<WhenPrompt template="{?context}Initialize this Sidekick for an ACP attachment.{?rest}" />

<Let as="ready" select="code">
```xmd
<Output>Scripted Sidekick ready.</Output>
```
</Let>
{ready}

<WhenPrompt>
{?context}The person says:

Count the Saturday parcels.
</WhenPrompt>

<Let as="submission" select="code">
`````xmd
<Let as="entry" select="code">
````xmd
Sidekick parcel count.

```sh exec silent
printf ready > at-sidekick-round
while [ ! -f release-sidekick-round ]; do sleep 0.05; done
```

Two parcels counted.
````
</Let>
<REPL.EntryInput>{entry}</REPL.EntryInput>
<REPL.Submit />
`````
</Let>
{submission}

<WhenPrompt template={"{?before}## REPL.Submit\n\nEntry entry-1 completed.{?rest}"} />

<Let as="done" select="code">
```xmd
<Output>The parcel Round finished.</Output>
```
</Let>
{done}
