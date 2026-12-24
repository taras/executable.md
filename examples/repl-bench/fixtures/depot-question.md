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
  <Elicit as="opening" schema={{type:"object",title:"Depot opening",properties:{driver:{type:"string",title:"Driver",description:"Who takes the first van out, written the way the depot board has it, with the van's own number after it."},code:{type:"string",title:"Door code",writeOnly:true},gate:{type:"string",title:"Gate",enum:["east","west"]}},required:["driver","code","gate"],additionalProperties:false}}>Who opens the depot?</Elicit>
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
