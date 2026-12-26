<WhenPrompt template="{?context}Initialize this Sidekick for an ACP attachment.{?rest}" />

<Let as="ready" select="code">
```xmd
<Output>Document fixture ready.</Output>
```
</Let>
{ready}

<WhenPrompt template={"{?context}The person says:\n\nOpen the release notes."} />

<Let as="open" select="code">
```xmd
<Editor.Open path="docs/release.md" />
```
</Let>
{open}

<WhenPrompt template="Opened docs/release.md in Rounds.{?after}" />

<Let as="opened" select="code">
```xmd
<Output>The release notes are in Rounds.</Output>
```
</Let>
{opened}

<WhenPrompt template={"{?context}The person says:\n\nhalf a thought: open the checklist.{?after}"} />

<Let as="second" select="code">
```xmd
<Editor.Open path="docs/checklist.md" />
```
</Let>
{second}

<WhenPrompt template="{?before}Opened docs/checklist.md in Rounds.{?after}" />

<Let as="second_opened" select="code">
```xmd
<Output>The checklist is in Rounds.</Output>
```
</Let>
{second_opened}
