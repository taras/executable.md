# Connect to Google Antigravity

Run `deno task xmd run --deny-all examples/google-antigravity.md` from the checkout root. With the Antigravity CLI on `PATH`, `agy acp` starts its Agent Client Protocol server over standard input and output. Pass the whole command as the XMD agent name. This also works when the `antigravity` registry alias looks for `agy_acp_server.par` and cannot find it.

<Prompt agent="agy acp" timeout="60s" throwOnError={true} as="reply">Reply with exactly XMD_OK. Use no tools.</Prompt>
<AssertEquals actual={reply} expected="XMD_OK" />
<Output>{reply}</Output>
