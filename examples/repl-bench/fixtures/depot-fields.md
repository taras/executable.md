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
  <Elicit as="opening">
    Who opens the depot?

    <Form.Input name="vans" label="Vans" help="How many go out first." type="number" required />
    <Form.Input name="announce" label="Announce it" type="boolean" />
    <Form.Select1 name="gate" label="Gate" required>
      <Form.Item label="East gate" value="e" />
      <Form.Item label="West gate" value="w" />
    </Form.Select1>
    <Form.Secret name="code" label="Door code" required />
  </Elicit>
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
