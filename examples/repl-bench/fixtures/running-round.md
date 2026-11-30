<WhenPrompt template="{?context}Initialize this Sidekick for an ACP attachment.{?rest}" />

<Let as="ready" select="code">
```xmd
<Output>Conversation fixture ready.</Output>
```
</Let>
{ready}

<WhenPrompt template={"{?context}The person says:\n\nReview checkout."} />

<Let as="submit" select="code">
~~~~xmd
<Let as="entry" select="code">
~~~xmd
```sh exec
while [ ! -f start ]; do sleep 0.05; done
```
<AgentProvider name="bench-running-round" defaultAgent="claude"><Session name="coder"><Prompt text="Inspect cart.md" /></Session></AgentProvider>
~~~
</Let>
<REPL.EntryInput>{entry}</REPL.EntryInput>
<REPL.Submit />
<REPL.Entry.Output entry={1} />
~~~~
</Let>
{submit}

<WhenPrompt template={"{?before}## REPL.Submit\n\nEntry entry-1 completed.{?receipt}## REPL.Entry.Output\n\n```json\n{\n  \"entry\": 1,\n  \"status\": \"completed\",\n  \"text\": \"Checkout output witness.{?after}"} />

<Let as="done" select="code">
```xmd
<Output>Checkout review complete.</Output>
```
</Let>
{done}
