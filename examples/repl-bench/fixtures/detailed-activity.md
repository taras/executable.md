<WhenPrompt template="{?context}Initialize this Sidekick for an ACP attachment.{?rest}" />

<Let as="ready" select="code">
  ```xmd
  <Output>Conversation fixture ready.</Output>
  ```
</Let>
{ready}

<WhenPrompt template={"{?context}The person says:\n\nFirst question."} />

<Let as="earlier" select="code">
  ```xmd
  <Output>Earlier reply</Output>
  ```
</Let>
{earlier}

<WhenPrompt as="request" template={"{?context}The person says:\n\nInspect active work: {?mode}."} />

<Let as="named" value={request.mode === "named" || request.mode === "multiline"} />
<Let as="sessionName" value={request.mode === "multiline" ? "review\nnotes" : "review"} />
<Let as="fence" value={'```'} />
<Let as="hold" value={'import pathlib,time\nwhile not pathlib.Path("GATE").exists(): time.sleep(0.02)'} />
<Let as="wait" value={fence + 'python3 exec\n' + hold.replace('GATE', 'session-release') + '\n' + fence} />
<Let as="prompt" value={
  (named ? '<Agent name="codex">\n<Session name={' + JSON.stringify(sessionName) + '}>' : '<Agent>\n<Session>') + '\n\n' +
  fence + 'python3 exec\n' + hold.replace('GATE', 'prompt-enter') + '\n' + fence + '\n\n' +
  '<Prompt text="Observe activity." />\n\n' + wait + '\n\n</Session>\n</Agent>'
} />
<Let as="shell" value={
  fence + 'python3 exec\n' + hold.replace('GATE', 'shell-enter') + '\n' + fence + '\n\n' +
  fence + 'sh exec\nCOMMAND_WITNESS() { printf "%s\\n" OUTPUT_WITNESS; }\nCOMMAND_WITNESS ARGUMENT_WITNESS\nwhile [ ! -f shell-exit ]; do sleep 0.02; done\n' + fence + '\n\n' + wait
} />

<Let as="submit" select="code">
  ```xmd
  <Let as="entry" value={ENTRY_PLACEHOLDER} />
  <REPL.EntryInput>{entry}</REPL.EntryInput>
  <REPL.Submit />
  ```
</Let>
<Let as="reply" value={submit.replace("ENTRY_PLACEHOLDER", JSON.stringify(request.mode === "shell" ? shell : prompt))} />
{reply}
