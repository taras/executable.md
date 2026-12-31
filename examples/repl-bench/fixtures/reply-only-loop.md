<!-- Sidekick answers each message and leaves a finished Round with the person. -->

<Loop>
  <Sidekick.NextMessage as="input" />
  <Prompt as="code">{input}</Prompt>
  <Sidekick.Evaluate code={code} as="result" />
</Loop>
