<WhenPrompt template="{?context}Initialize this Sidekick for an ACP attachment.{?rest}" />

<Let as="ready" select="code">
  ```xmd
  <Output>Gate Sidekick ready.</Output>
  ```
</Let>
{ready}

<WhenPrompt template={"{?context}The person says:\n\nPlan the gates."} />

<Let as="first" select="code">
  ```xmd
  <Output>
  Gate log 01.
  Gate log 02.
  Gate log 03.
  Gate log 04.
  Gate log 05.
  Gate log 06.
  Gate log 07.
  Gate log 08.
  Gate log 09.
  Gate log 10.
  Gate log 11.
  Gate log 12.
  Gate log 13.
  Gate log 14.
  Gate log 15.
  Gate log 16.
  Gate log 17.
  Gate log 18.
  Gate log 19.
  Gate log 20.
  Gate log 21.
  Gate log 22.
  Gate log 23.
  Gate log 24.
  Gate log 25.
  Gate log 26.
  Gate log 27.
  Gate log 28.
  Gate log 29.
  Gate log 30.
  Gate log 31.
  Gate log 32.
  Gate log 33.
  Gate log 34.
  Gate log 35.
  Gate log 36.
  Gate log 37.
  Gate log 38.
  Gate log 39.
  Gate log 40.
  Gate log 41.
  Gate log 42.
  Gate log 43.
  Gate log 44.
  Gate log 45.
  </Output>
  <Elicit as="gate"><Form.Select1 name="gate" label="gate" required><Form.Item label="east" value="east" /><Form.Item label="west" value="west" /></Form.Select1>Which gate opens first?</Elicit>
  ```
</Let>
{first}

<WhenPrompt template="{?feedback}" />

<Let as="noted" select="code">
  ```xmd
  <Output>Gate noted.</Output>
  ```
</Let>
{noted}

<WhenPrompt template={"{?context}The person says:\n\nPlan them again."} />

<Let as="second" select="code">
  ```xmd
  <Output>
  Asking again.
  </Output>
  <Elicit as="gate"><Form.Select1 name="gate" label="gate" required><Form.Item label="east" value="east" /><Form.Item label="west" value="west" /></Form.Select1>Which gate opens first?</Elicit>
  ```
</Let>
{second}

<WhenPrompt template="This scenario has no additional expected instruction." />
