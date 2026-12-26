<WhenPrompt template="{?context}Initialize this Sidekick for an ACP attachment.{?rest}" />

<Let as="ready" select="code">
  ```xmd
  <Output>Depot Sidekick ready.</Output>
  ```
</Let>
{ready}

<WhenPrompt template={"{?context}The person says:\n\nOpen the depot."} />

<Let as="asked" select="code">
  ```xmd
  <Elicit as="opening"><Form.Input name="driver" label="Driver" help="Who takes the first van out, written the way the depot board has it, with the van's own number after it." required /><Form.Secret name="code" label="Door code" required /><Form.Select1 name="gate" label="Gate" required><Form.Item label="east" value="east" /><Form.Item label="west" value="west" /></Form.Select1>Who opens the depot?</Elicit>
  ```
</Let>
{asked}

<WhenPrompt template="{?feedback}" />

<Let as="noted" select="code">
  ```xmd
  <Output>Depot noted.</Output>
  ```
</Let>
{noted}

<WhenPrompt template="This scenario has no additional expected instruction." />
