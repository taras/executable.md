<WhenPrompt template="{?context}Initialize this Sidekick for an ACP attachment.{?rest}" />

<Let as="ready" select="code">
  ```xmd
  <Output>Scripted Sidekick ready.</Output>
  ```
</Let>
{ready}

<WhenPrompt template="{?context}Prepare for parcel review." />
<Let as="prepared" value={"<Output>Ready to verify parcels.</Output>"} />
{prepared}

<WhenPrompt template="{?context}Check parcel 12." />
<Let as="submit12" value={"<REPL.EntryInput>Parcel 12 verified.</REPL.EntryInput><REPL.Submit />"} />
{submit12}
<WhenPrompt template="{?before}Entry entry-12 completed.{?after}" />
<Let as="done12" value={"<Output>Parcel control 12 acknowledged.</Output>"} />
{done12}

<WhenPrompt template="{?context}Check parcel 13." />
<Let as="submit13" value={"<REPL.EntryInput>Parcel 13 verified.</REPL.EntryInput><REPL.Submit />"} />
{submit13}
<WhenPrompt template="{?before}Entry entry-13 completed.{?after}" />
<Let as="done13" value={"<Output>Parcel control 13 acknowledged.</Output>"} />
{done13}

<WhenPrompt template="{?context}Check parcel 14." />
<Let as="submit14" value={"<REPL.EntryInput>Parcel 14 verified.</REPL.EntryInput><REPL.Submit />"} />
{submit14}
<WhenPrompt template="{?before}Entry entry-14 completed.{?after}" />
<Let as="done14" value={"<Output>Parcel control 14 acknowledged.</Output>"} />
{done14}

<WhenPrompt template="{?context}Check parcel 15." />
<Let as="submit15" select="code">
  ```xmd
  <Let as="source" value={'<File path="parcel.md" />'} />
  <REPL.EntryInput>{source}</REPL.EntryInput>
  <REPL.Submit />
  ```
</Let>
{submit15}
<WhenPrompt template="{?before}Entry entry-15 completed.{?after}" />
<Let as="done15" value={"<Output>Parcel control 15 acknowledged.</Output>"} />
{done15}

<WhenPrompt template="{?context}Check parcel 16." />
<Let as="submit16" value={"<REPL.EntryInput>Parcel 16 verified.</REPL.EntryInput><REPL.Submit />"} />
{submit16}
<WhenPrompt template="{?before}Entry entry-16 completed.{?after}" />
<Let as="done16" value={"<Output>Parcel control 16 acknowledged.</Output>"} />
{done16}

<WhenPrompt template="{?context}Check parcel 17." />
<Let as="submit17" value={"<REPL.EntryInput>Parcel 17 verified.</REPL.EntryInput><REPL.Submit />"} />
{submit17}
<WhenPrompt template="{?before}Entry entry-17 completed.{?after}" />
<Let as="done17" value={"<Output>Parcel control 17 acknowledged.</Output>"} />
{done17}
