<WhenPrompt template="{?context}Initialize this Sidekick for an ACP attachment.{?rest}" />

<Let as="ready" select="code">
  ```xmd
  <Output>Scripted Sidekick ready.</Output>
  ```
</Let>
{ready}

<WhenPrompt>
  {?context}The person says:

  Where are parcels A17 and B99?
</WhenPrompt>

<Let as="searches" select="code">
  ```xmd
  <REPL.Search query="A17" scope="files" />
  <REPL.Search query="B99" scope="files" />
  ```
</Let>
{searches}

<WhenPrompt template={"## REPL.Search{?found}Parcel A17 is in bay 4.{?rest}## REPL.Search{?missing}\"matches\": []{?after}"} />

<Let as="answer" select="code">
  ```xmd
  <Output>Parcel A17 is in bay 4. No file mentions B99.</Output>
  ```
</Let>
{answer}

<WhenPrompt>
  {?context}The person says:

  Thank you.
</WhenPrompt>

<Let as="next" select="code">
  ```xmd
  <Output>You are welcome.</Output>
  ```
</Let>
{next}
