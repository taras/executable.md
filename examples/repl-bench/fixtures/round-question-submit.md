<WhenPrompt template="{?context}Initialize this Sidekick for an ACP attachment.{?rest}" />

<Let as="ready" select="code">
  ```xmd
  <Output>Scripted Sidekick ready.</Output>
  ```
</Let>
{ready}

<WhenPrompt>
  {?context}The person says:

  Run the fixture entry.
</WhenPrompt>

<Let as="submission" select="code">
  ````xmd
  <Let as="entry" select="code">
  ```xmd
  <Elicit schema={{type:"object",properties:{headline:{type:"string",minLength:1}},required:["headline"],additionalProperties:false}} as="headline">Which empty-cart message should I use?</Elicit>

  <Output><Json value={headline} /></Output>
  ```
  </Let>
  <REPL.EntryInput>{entry}</REPL.EntryInput>
  <REPL.Submit />
  ````
</Let>
{submission}
