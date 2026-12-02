<Test name="A refused CLI run captures both streams">
  <XMD.Run args={["--eval", "XMD_RUN_STDOUT_MARKER\n\n<ReporterStderrMarker />\n", "--raw"]} as="result" />
  <AssertEquals actual={result.exitCode} expected={1} />
  <AssertStringIncludes actual={result.stdout} expected="XMD_RUN_STDOUT_MARKER" />
  <AssertStringIncludes actual={result.stderr} expected="ReporterStderrMarker" />
</Test>
