<WhenPrompt template="{?context}Initialize this Sidekick for an ACP attachment.{?rest}" />
<Let as="ready" select="code">
```xmd
<Output>Parcel fixture ready.</Output>
```
</Let>
{ready}

<WhenPrompt template="{?context}parcel-lines.md" />
<Let as="source" select="code">
```xmd
<Output>Inspecting parcel lines.</Output>
<REPL.EntryInput>One parcel.</REPL.EntryInput>
<REPL.Submit />
```
</Let>
{source}
<Each in={[2,3,4,5,6,7]} let="n">
  <Let as="more" select="code">
  ```xmd
  <REPL.EntryInput>Another parcel.</REPL.EntryInput>
  <REPL.Submit />
  ```
  </Let>
  {more}
</Each>
<WhenPrompt template="{?feedback}" />
<Let as="read" select="code">
```xmd
<REPL.Bindings />
```
</Let>
{read}

<WhenPrompt template="{?bindings}" />
<Let as="done" select="code">
```xmd
<Output>Parcel lines recorded.</Output>
```
</Let>
{done}
