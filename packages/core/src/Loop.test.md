# Loop

`<Loop>` repeats a region of a document. It is a directive the expansion engine
handles itself, so there is no `Loop.md` to import and nothing to install before
using it.

Without a `max`, the body repeats until a `<Break>` ends it. A loop that never
reaches one keeps going until something in it fails or the document is stopped.

<Test name="A loop with no bound repeats until its Break">
<Let as="waited" value={0} />
<Let as="messages"><Loop><Let as="waited" value={waited + 1} />m<If condition={waited === 4}><Break /></If></Loop></Let>
<AssertEquals actual={messages} expected={"mmmm"} />
</Test>

`max` limits how many times the body expands, in document order.

<Test name="The body expands exactly max times">
<Let as="thrice"><Loop max={3}>x</Loop></Let>
<AssertEquals actual={thrice} expected={"xxx"} />
</Test>

<Test name="A bound of one expands the body once">
<Let as="once"><Loop max={1}>x</Loop></Let>
<AssertEquals actual={once} expected={"x"} />
</Test>

Reaching `max` completes the loop normally. Exhaustion is not a failure — the
document around the loop decides what an exhausted bound means, and content
after `</Loop>` renders as it would anywhere else.

<Test name="Reaching max completes normally and the document continues">
<Let as="ordered">before|<Loop max={2}>x</Loop>|after</Let>
<AssertEquals actual={ordered} expected={"before|xx|after"} />
</Test>

The bound is an ordinary expression, so it reads whatever the document has
already bound.

<Test name="The bound reads a binding the document already made">
<Parse schema={{ type: "object", properties: { attempts: { type: "number" } }, required: ["attempts"] }} as="policy">
{ "attempts": 4 }
</Parse>
<Let as="bounded"><Loop max={policy.attempts}>x</Loop></Let>
<AssertEquals actual={bounded} expected={"xxxx"} />
</Test>

`<Loop>` opens no binding scope. Every iteration expands in the enclosing
environment, so an iteration reads what earlier ones bound.

<Test name="An iteration reads what an earlier one bound">
<Let as="tally">.</Let>
<Loop max={3}><Let as="tally">{tally}.</Let></Loop>
<AssertEquals actual={tally} expected={"...."} />
</Test>

For the same reason the final values stay readable after the loop, which is how
a document acts on what the repetition produced.

<Test name="The final binding is readable after the loop">
<Loop max={2}><Let as="attempt">last attempt</Let></Loop>
<AssertEquals actual={attempt} expected={"last attempt"} />
</Test>

Loops nest, and the inner loop runs again for every iteration of the outer one.

<Test name="Nested loops multiply">
<Let as="nested"><Loop max={2}>(<Loop max={3}>i</Loop>)</Loop></Let>
<AssertEquals actual={nested} expected={"(iii)(iii)"} />
</Test>

`name` is optional and diagnostic only. It labels the loop in the errors the
loop reports and changes nothing about what the loop renders or binds.

<Test name="A name does not change what the loop renders">
<Let as="named"><Loop name="planning" max={2}>y</Loop></Let>
<AssertEquals actual={named} expected={"yy"} />
</Test>

<Test name="A name is not published as a binding">
<Let as="probe"><Loop name="planning" max={1}>({name})({planning})</Loop></Let>
<AssertEquals actual={probe} expected={"({name})({planning})"} />
</Test>
