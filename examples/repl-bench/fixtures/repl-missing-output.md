<WhenPrompt template="{?context}Initialize this Sidekick for an ACP attachment.{?rest}" />

<Let as="ready" select="code">
  ```xmd
  <Output>Scripted Sidekick ready.</Output>
  ```
</Let>
{ready}

<WhenPrompt>
  {?context}The person says:

  Did the rebase succeed?
</WhenPrompt>

<Let as="prose" select="code">
  ````xmd
  The rebase succeeded. Its report was `<Output>` and List<String>.
  ````
</Let>
{prose}

<WhenPrompt template={"Generated program was refused - nothing ran, because the response has no <Output> block{?reason}Resend the answer inside <Output>...</Output>{?after}"} />

<Let as="corrected" select="code">
  ```xmd
  <Output>The rebase succeeded.</Output>
  ```
</Let>
{corrected}

<WhenPrompt>
  {?context}The person says:

  Read the bindings.
</WhenPrompt>

<Let as="control" select="code">
  ```xmd
  <REPL.Bindings />
  ```
</Let>
{control}

<WhenPrompt template="{}" />

<Let as="read" select="code">
  ```xmd
  <Output>There are no bindings.</Output>
  ```
</Let>
{read}
