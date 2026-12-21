<WhenPrompt template="{?context}Initialize this Sidekick for an ACP attachment.{?rest}" />

<Let as="ready" select="code">
  ```xmd
  <Output>Conversation fixture ready.</Output>
  ```
</Let>
{ready}

<WhenPrompt template={"{?context}The person says:\n\nRead the parcel labels."} />

<Let as="first" select="code">
  ```xmd
  <Output>I’ll check the first label.</Output>
  <REPL.File.Read request={{"path":"labels/first.md","lines":"1"}} />
  <REPL.Submit />
  ```
</Let>
{first}

<WhenPrompt template="{?before}REPL.Submit refused:{?reason}" />

<Let as="second" select="code">
  ```xmd
  <Output>I’ll check the second label.</Output>
  <REPL.File.Read request={{"path":"labels/second.md","lines":"1"}} />
  <REPL.Submit />
  ```
</Let>
{second}

<WhenPrompt template="{?packet}" as="secondReturn" />

<Let as="duplicate" select="code">
  ```xmd
  <Output>I’ll check the duplicate label.</Output>
  <REPL.File.Read request={{"path":"labels/second.md","lines":"1"}} />
  <REPL.Submit />
  ```
</Let>
{duplicate}

<WhenPrompt template="{?packet}" as="duplicateReturn" />
<If condition={duplicateReturn.packet !== secondReturn.packet}>
  <Fail message="The second and duplicate file requests received different packets." />
</If>

<Let as="done" select="code">
  ```xmd
  <Output>Parcel labels checked.</Output>
  ```
</Let>
{done}
