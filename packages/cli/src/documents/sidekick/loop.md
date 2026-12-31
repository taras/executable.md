<Loop>
  <Sidekick.NextMessage as="input" />

  <Loop>
    <Prompt as="code">{input}</Prompt>
    <Sidekick.Evaluate code={code} as="result" />
    <Let as="input" value={result.ok ? result.value : result.error.message} />
    <If condition={input === null}>
      <Break />
    </If>
  </Loop>
</Loop>
