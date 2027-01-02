# The XMD REPL

`xmd repl` is a full-screen terminal you keep working in. Submit an XMD entry,
watch it run for real, submit the next one when it settles, and look at what any
of them did — while they are running and afterwards, in this process or in
another one.

```bash
xmd repl                                  # a fresh execution with an empty draft
xmd repl 'xmd://repl/<execution>/entries' # reopen exactly that retained history
xmd repl --deny-all                       # the same, answering every agent request with no
xmd repl --sidekick-agent claude           # the same, with a Sidekick that talks to claude
xmd repl --sidekick-loop ../review-loop.md # the same, with that file as Sidekick's loop
xmd repl --include ../shared --include=/absolute/other
xmd repl 'xmd://repl/<execution>/entries' --include ../shared
```

## The command line, and the order it is read in

`xmd repl --attach <sessionId>` connects one interactive UI to an exact live
parent-owned XMD child. It accepts one returned ID, with no cold location or
`--sidekick-acp`. Grammar is checked before connection or terminal acquisition.
An unknown/ended reference and a second UI refuse without replacement or takeover.
The normal interactive command retains terminal-before-history preflight; child
hosting is a separate terminal-free path.

`xmd repl LOCATION [options]` opens retained history. Supply the location
immediately after `repl`, before the options. Without a location in that slot,
the command starts a fresh execution. A location-shaped option value belongs
to its option.

The command takes the five Agent options `xmd run` takes, with the same
spellings, descriptions and defaults:
`--agent-provider` (default `acpx`), `--default-agent` (falling back to
`DEFAULT_AGENT_NAME`), and the mutually exclusive `--approve-all`,
`--approve-reads` and `--deny-all`. An unstated permission line means
`--approve-reads`.

Its Sidekick selection has a separate option:
`--sidekick-agent` names the agent a fresh Sidekick conversation is opened
under. It is a separate selection rather than a second spelling of
`--default-agent` — that one is the agent a `<Session>` an entry writes means
by default, and who a person talks to about their entries is not the same
choice as who their entries talk to. Unstated, it falls back to
`DEFAULT_AGENT_NAME` and then to this build's own default; `--default-agent` is
never its fallback, and either one may be written without the other. Both
reach the one selected `--agent-provider`, and no permission option an entry
runs under grants the Sidekick a tool of its own — its conversations install
that same selected provider with constraints of their own rather than
inheriting what an entry runs under: no tools, no MCP servers, every native
request denied without asking, and no customization of the agent's own system
prompt.

An explicit Markdown file path such as `--sidekick-agent ./fixture.md` selects a
scripted Sidekick. Resolve it in the contextual launch directory and snapshot
its source before entering the terminal UI. A missing or unreadable file refuses
startup. Behavior errors surface through the Markdown TestAgent worker when it
opens or serves the conversation. Each scripted conversation gets its own
scenario and retains the selected fixture's identity. A saved conversation under
a named agent keeps that name when the startup selection changes. Scripted
scenarios live for the invoking process, which joins their workers on teardown.

`--sidekick-loop` names the file that runs [Sidekick's loop](#sidekicks-loop), in
place of the packaged document. The path is relative to the launch directory or
absolute, and may be outside the project. A saved location accepts it too. A file that
is missing or cannot run refuses startup with the reason and its line, and creates no
session. The option is refused when the command joins a live child, because that REPL
already has its loop.

Cold startup settles an unfinished entry's recorded project before loading any
plugin or finalizing the profile. An available original directory with a different
canonical root is offered explicitly without a default answer. Acceptance binds
its retained spelling for relative plugins, includes and mount sources; decline,
cancellation, EOF or a failed presentation starts no live session and appends
nothing. Unavailable, inaccessible, non-directory or canonically changed originals
refuse without a replacement-path prompt. Matching roots require no question.
A host unable to answer refuses a required switch. A finalized profile with
incompatible roots refuses rather than being reinstalled.

Use `--include` to select existing component directories, as with `xmd run` and
`xmd test`. Both `--include <directory>` and `--include=<directory>` accept a
value. Repetition preserves occurrence order, and the first directory defining
an ordinary component wins. Explicit values replace the default search list
`["components", "."]`; omitting the option keeps both defaults. Relative paths
resolve from the invocation's contextual working directory, and absolute paths
stay absolute. The command captures them after startup selects the project.
After the execution id is known, its session/components directory is appended
once. This effective list serves execution, validation, entry Syntax and the
packaged Plan's draft check. Configured definitions win over session definitions;
only genuine absence falls through, and a selected malformed or unreadable
component fails. These directories select ordinary components and grant no
permission; canonical protected components keep their implementations.

`--allow-absolute` is the shared run/REPL boolean switch, default off. It
enables absolute host Dir selection within effective write and enclosing
restrictions. A nested opt-in cannot widen an enclosing denial. File,
File.Delete and Glob operands remain relative. Agent permission switches grant
none of this permission.

Add an external host directory with a required document destination:

```sh
xmd repl --allow-absolute --mount /work/manuals:/reference --mount /work/fixtures:/fixtures
```

Both `--mount SOURCE:TARGET` and `--mount=SOURCE:TARGET` repeat. Split at the last
colon: drive-qualified SOURCE paths retain their drive colon. SOURCE resolves
lexically against the captured invocation cwd, without stat, creation, realpath
or permission. No tilde, environment, URI or escape expansion is performed.
TARGET is absolute POSIX document spelling: reject NUL, backslash, colon,
`//`, `..` segments, normalized `/`, duplicates and overlapping destinations.
Normalize repeated separators, dot segments and trailing separators. Disjoint
pairs are sorted; equality is exact normalized spelling, without filesystem
identity, symlink or case-fold equivalence. Sources may coincide.

`<Dir path="/reference">` ensures the selected SOURCE before children use it as
actual cwd. File reads/writes/deletions retain their relative operands; Glob
retains its patterns and a foreground process its argv. The mapping grants no
permission, Git operation or native Agent tooling. New mapped absolute ensures,
including converted relative operands, require the explicit absolute opt-in
and effective write permission. The command's own cwd and a
held conversation's cwd never move. Under the unchanged
`/work/manuals/docs:/reference` pair, a new nested `..` follows authored `/`,
ensures ordinary host `/`, and only its own Unit allows children there. Scope
exit restores `/reference` and its source. On Windows, component-changing document
spellings refuse before provider work; native SOURCE paths keep native spelling.

The execution carries an immutable private authored/actual directory frame
beside its expansion environment through ordinary bodies, projections and
admitted generated work. No Context publishes that frame. Canonical Dir prepares
its effective request and candidate frame together; only its own validated
ensure Unit, after applicable acknowledgement, admits the candidate's children.

Conversion of interpreted document paths preserves their components. On Windows,
document backslashes, colons and components ending in a dot or space refuse
before an effective request or child frame exists. Plain `.` and `..` remain
document navigation, and the captured host drive root supplies an unmapped
document root. Native SOURCE spelling remains native.

Fresh interactive startup checks the command line before entering the terminal.
Cold startup validates the location and checks for an interactive terminal, then
restores the project before loading relative plugins and checking the composed
line. Plugin installation follows strict parsing in either case.

The following checks apply before opening the live profile:

1. **The line.** A token that is not the location or one of its declared options,
   a switch given a value, a value option given none or an empty one, and a
   second location are each refused here. Locations after options also refuse.
2. **The Agent configuration.** Two permission switches together and an unknown
   `--agent-provider` are refused next, before any adapter exists.
3. **The command assembly.** Invocation cwd, configured absolute directories,
   selected Plugins, Agent stack, provider dependencies and permission mode are
   captured once in the command scope. The mount table is admitted at this boundary
   before the live profile opens. On cold reopen, the restored project is
   established before composing plugin option definitions. After storage supplies the execution id,
   one immutable execution profile adds session/components and constructs the
   includes-dependent Plan declaration and vocabulary. No Plugin or Agent stack
   is installed again, and every entry uses the same finalized search list.
4. **The live terminal.** Fresh interactive startup checks for a terminal after
   validating its options. Cold startup uses the terminal that presented the
   restore. Over a pipe the command refuses without opening a live session.

Nothing here starts an agent. An entry that asks for none materializes no
adapter at all; the provider validates availability the first time a turn wants
one.

## The session workspace

Responses, manual entries and Sidekick submissions start in the selected launch
project. Ordinary `File path="notes.md"` writes there. Session storage remains
separate: `<REPL.ComponentDir><File path="Greeting.md">Hello</File></REPL.ComponentDir>`
writes session/components/Greeting.md without invoking it, and later invocation
uses the caller's cwd. AssetDir selects read-only session/assets. Other private
session storage grants no document file access even when stored beneath the project.

Fresh publication and legacy first-message publication ensure components before
the pair is ready. An existing directory and its files survive; a non-directory
refuses without replacement. Cold reading ensures nothing: an older pair missing
components remains unchanged, and a later authorized File write creates its
parents. Exit preserves storage; a second session has its own components and assets.
Journal layout and legacy publication remain unchanged.

New Repository selections use the configured host managed root. Existing
`workspace: true` entries retain their session-relative placement and managed root;
acknowledged paths and results remain unchanged. Current permissions and fixed
file limits still govern new operations in those continuations.

The host binds cwd on the actual response, validation and entry owners through
ordinary Env middleware at min. Nested contexts restore the enclosing directory
on every exit. This grants no permission or native tool, changes no source bytes
and selects no Repository. The selected project remains the basis for
invocation-relative options. A Git element outside a lexical Repository acts on
the checkout its own working directory is in, as
[The repository a directory is in](#the-repository-a-directory-is-in) describes.
Authenticated Git reads retain
their owner; a Repository value grants no File access outside the fixed roots.
The Sidekick's native conversation keeps its recorded identity and configuration.

Read `<Guide.Environment />` and `<Guide.Entries />` for the component-writing,
discovery, later submission and output-reading journey. Current
`<REPL.Environment />` reports the response's actual cwd and fresh effective
file read/write/absolute policy. Build facts identify the running runtime and
version, the source checkout and its Git revision and local changes observed at
launch, or the compiled executable path. Unavailable facts are explicit
unknowns. The revision names the checkout's HEAD, and the change observation
describes what Git reports at launch. Neither is a fingerprint of the loaded
program.

The launch arguments are an ordered JSON array with the runtime executable and
source entrypoint where applicable. The POSIX command renders the same argument
boundaries and includes required launch directory and environment overrides.
The child inherits the caller's environment along with any stated overrides.
For Node, inherited `NODE_OPTIONS` with a cwd-relative runtime operand also
requires the host's launch directory. The report states the directory and
leaves the inherited option values in the caller's environment.
When the launch command is available, append the desired XMD subcommand and options to start a child. The required launch directory, when
present, belongs to the runtime invocation. The response's working directory
still belongs to the user's project. Reading these facts performs no launch
and grants no execution permission.

`current response policy` describes the invoking scope. `submitted-entry start policy (session scope; entry content may narrow
it)` is observed afresh through a joined read in the actual session entry-task
owner, not copied from CLI flags or response policy. `approved import` separately
states eligibility under current response read/write plus required individual
approval, independent of absolute; it establishes neither validation nor approval.
These XMD-operation observations grant nothing and describe neither native
tools, component admission nor nested scopes of a running entry. Reading them
starts no entry, target filesystem work, import prompt or provider/model call;
a failed read presents no partial policy. The callback ends with its owner.

The guides teach relative paths resolved from the current working directory,
including inside a scoped Dir. A leading slash does not mean the workspace
root. Sidekick uses the approved import control for intentional external host
file inputs instead of reaching them through absolute File, command or Dir
paths. Absolute host Dir selection requires the invocation's explicit opt-in. A
leading slash retains its host meaning. Repository/Worktree paired placement
stays with its provider and grants no absolute permission.

## Importing a host asset

Import a non-repository file directly in a Sidekick response:

```xmd
<REPL.ImportAsset source="/known/external/mock ü.html" destination="assets/mock ü.html" />
```

Both nonempty string props are required. The control accepts only this
self-closing form and these two props. Propose `assets/<original filename>`,
preserving its spelling. Repository inputs follow repository acquisition.
The root supplies the existing session workspace; response cwd cannot select
another destination root. New destinations must name a file beneath this session's
assets/ subtree. Other session paths refuse before approval or destination work.
Missing workspace or host importer refuses.

The question shows the exact resolved source, absolute destination and returned
workspace-relative path, then states: `Import copies this file into your session
assets folder.` It offers Import and Decline, with neither selected. An untouched
or invalid answer leaves the same question pending. Closing hides the form and
leaves it unanswered. Stop withdraws this question and joins its response while
an entry's independent question stays waiting.

Before Import, only permitted metadata resolution occurs: no source-content
read, parent creation, staging allocation or destination-data write. Decline and
cancellation during approval produce none of those effects. Effective read and
write restrictions apply before metadata and again after approval; publication
rechecks write permission. Approval grants no native Agent tool or ordinary
Files permission. Absolute denial does not prevent this separately approved
import, and approval never installs an absolute allowance. Canonical destination
checks before approval, after approval and immediately before publication keep assets-root and parent links inside that subtree.
Existing copies and acknowledged outcomes at older paths remain unchanged.

Import preserves exact source bytes, including binary data, and leaves the
source unchanged. Absolute or escaping destinations and observed outward parent
links refuse. A file, directory or symlink occupying the destination, including
a dangling link or a late collision, survives. Choose a new explicit destination
and obtain fresh approval; import neither replaces nor chooses an alternate name.

The final file appears only after a complete private byte copy. Successful
feedback is exactly its relative path, after native completion, cleanup and
outcome acknowledgement. Temporary work belongs to the response; Stop and Exit
join native requests before removing incomplete staging. If an issued publication
completes during cancellation or feedback fails after publication, complete bytes
may remain. Cleanup preserves them. An uncertain publication, cleanup failure or
failed outcome append stops the exchange without successful feedback or automatic
retry. The retained intent stays unfinished.

Later ordinary entries read the session copy through AssetDir, including after
the external source changes or disappears and after cold reopen. The project's
assets path is an independent ordinary path. Passive inspection
imports nothing and asks nothing. History retains operands and outcomes, never
asset bytes, and supplies no crash recovery or destination adoption.

## Project and session file contexts

New responses and all ordinary entries start in the launch project. Sidekick
XMD Files access reaches that fixed project, read-only session/assets and this
session's components, excluding other private session storage even beneath the
project. A cwd, mount, absolute opt-in or Repository value grants no additional
file authority. Terminal host operations enforce canonical effective destinations
after transformations and effective permissions before target I/O. Acknowledged
composed answers restore before current live checks. This is an XMD boundary,
not an operating-system sandbox for shell or trusted native code.

`<REPL.AssetDir><File path="mock.html" /></REPL.AssetDir>` reads the session
copy of `assets/mock.html`. It also supports ordinary Glob capture with relative
patterns. Entering it creates nothing; writes, delete, ensures and temporary
allocation remain denied even through nested projected scopes.

`<REPL.ComponentDir><File path="Greeting.md">Hello</File></REPL.ComponentDir>`
publishes session source without invoking it. Both paired components take no
root/session prop, project once, return ordinary rendered text with optional
`as`, and restore enclosing cwd and permissions. Configured components still
win; invoking a definition needs no preliminary source read. Outside these
scopes, File operands are ordinary project paths. Testing remains session-owned.

## The shared checklist

The person edits the checklist in the TODO tab. Sidekick responses read it with `<Sidekick.Todo />`.
A bare read returns the exact `todo.md` source when it contains tasks, or
“The checklist is empty.” A Sidekick response sends this text to the Sidekick
as control feedback. The person sees content published through an explicit
`Output`. Ordinary entries have no `Sidekick.Todo` declaration.

`<Sidekick.Todo as="items" />` binds an ordered array of items with `text` and
`completed` fields. One `todo.md` in the session workspace owns this list across
entries, directories and chat selections. A missing file represents an empty
checklist and reading it creates nothing. Reopening restores the file with no
pending changes, recovery marker or automatic prompt.

The paired form requires `as` before projecting its body. It takes exactly one
fenced unified diff and binds its own committed items. Both bound forms render
nothing. A completed retained result restores its historical value without
rereading or rewriting the file. Bound invocations in a Sidekick response also
receive ordinary designated result feedback.

````xmd
<Sidekick.Todo as="items">
```diff
@@ -1 +1 @@
-- [ ] Review the proposal
+- [x] Review the proposal
```
</Sidekick.Todo>
````

Source contains blank lines and flat, unindented `- [ ] text`, `- [x] text` or
`- [X] text` tasks. Inline Markdown source, untouched lines, trailing spaces,
LF/CRLF and final-newline disposition survive edits. Unsupported lines and
images refuse with their line location. Malformed UTF-8 refuses without a
fabricated line number or byte replacement. Literal U+FFFD remains valid;
an initial BOM remains part of the source and the flat grammar refuses it.

All hunks match their declared old positions exactly. Bare hunks or optional
`todo.md`, `a/todo.md` and `b/todo.md` headers are accepted, including valid
no-final-newline markers. Fuzzy, malformed, multi-file, rename and binary patches
refuse. A stale editor compares its complete opening source. Validation precedes
one existing Files replacement; a refusal or no-op changes nothing and creates
no change observation. Issued native work joins before mutation ordering or
session shutdown releases it. Unknown replacement acknowledgement stays unknown;
a later read establishes current contents only.

Selecting TODO shows the retained checklist in the Sidekick reading area.
Background task or message activity preserves the selected tab. `+` creates a
task. Task Space checks or reopens and Enter edits. Down from the last row of
the list creates another. Enter saves the editor, Escape cancels, arrows edit
its caret and Tab leaves the region. Tasks show ☐ when incomplete and ☑ when complete. Only the task with keyboard focus
on its label or an action shows ↑, ↓ and x beside its first displayed row for
move up, move down and remove. These controls share the list background.
Left/Right reaches them within the focused task row. Alt+Up/Down navigates locally
without reordering. The TODO tab is its fixed entry between the conversation
and Message. Background changes preserve focus, composer text and reading
positions.

The list fills the reading space allocated between the fixed controls and the
composer tray. Each fitted row of a wrapped label occupies one row of that
space. Short and empty lists leave inert space below their content and keep
Message in the same place. The header and `+` stay fixed, and Message normally
shows three value rows. Each wheel notch moves three fitted rows, clamped to
the list ends and the displayed extent of the focused task. Focus outside the
list allows scrolling to either end without moving focus.

Open tasks come first, in file order. Completed ones are behind one row below
them that counts them, and they start hidden in every live session:

```text
+
☐ Implement the grouping
☐ Complete the formatting
▸ Completed 9
```

Enter, Space or a click on that row shows them below it in file order, turns
its mark to ▾ and focuses it, and the same again hides them. There is no such row while no task
is completed. Completing a task while they are hidden moves focus to the next
open task, or to the counting row when none is left. Moving a task up or down
moves it past the next task of its own group. `todo.md` keeps its own order.

Completed rows use subdued strikethrough with readable focus. Markdown links
display their labels. Braces and component-like text execute nothing. Source
terminal escapes never reach the terminal.

The live TODO service owns external refresh independently of frame demand.
Explicit reads reread current source. Outside edits refresh views without
creating pending observations or wakes; invalid or unreadable source remains a
visible failure rather than stale items or empty success.

Committed human and component changes produce ordered, detached origin/diff/items
observations in the live TODO plugin. Prompt middleware selects one finite batch
at activation. Successful canonical completion retires only that batch; later
edits stay pending. Normal requests carry deltas. A failed or stopped request
marks recovery, so the next independently allowed prompt rereads and explicitly
supplies the fresh full checklist. Success returns later prompts to deltas.
Recovery starts no work and bypasses no hold or unknown-feedback refusal.

An idle eligible human commit can send one message through the existing dispatch,
with origin `todo`, label TODO change and a fresh ordinary message ID. Busy or
held edits consume no FIFO slot, and becoming idle starts nothing. Eligibility
includes joined entry readiness, storage/reopen state, admission and test
reservations, dispatch state, configuration, questions, permissions and readable
conversation state. The root rechecks after suspension. Refusal leaves no deferred
wake. Component changes use normal result feedback; external changes do neither.
The wake preserves Message and Draft takeover. Its text is:

```text
Review the committed TODO changes supplied with this request and continue
appropriately. Read Sidekick.Todo if you need the current checklist.
```

The checklist is a selected Plugin's `repl.tabs` contribution. Its tab owns
the checklist content and edit transitions. The session provides the measured
list and field, focus and viewport position. The same Plugin contributes the
live session service, the `Sidekick.Todo` response component, and the default-max
`Agent.prompt` content and resource middleware
that carries committed changes into a held turn's content. That middleware is
not a feature-owned provider rewrite: a held turn's own terminal keeps the
captured provider, the selected agent and the exact checked Session, and the
composed text it delegates is the text canonical publication and the matching
feedback acknowledgement retain. A profile without that value has no checklist
service, declaration or documentation, and leaves other contributions
untouched. [Selected Plugin session
services](#selected-plugin-session-services) owns when each part runs.

The held turn's private turn-local terminal validates the unchanged selected
agent, exact checked Session and timeout, bypasses ancestor minimum-priority
routing/default handlers, and calls the captured provider with its retained
receiver. Before native prompt subscription, core fixes the final XMD-composed
input in the pending canonical description and acknowledges matching feedback
intent. Canonical publication follows joined owning cleanup; middleware return
and `stream.done` establish no canonical outcome.

## Editing a project document

A Sidekick reply opens a project file for the person with
`<Editor.Open path="docs/release.md" />`. The document stands in the Round pane,
in the Rounds view at 72×20. Its first row names the file, with **Edited** beside
it while the text differs from what was last read from or written to disk. Source
line numbers stand beside the text. A long line wraps, and only its first row is
numbered. A tab is drawn as one `→`. Opening moves neither focus nor the view the
person is in. Ordinary entries have no `Editor.Open` declaration.

The path is relative to the project and follows the rules of
[`REPL.File.Read`](#workspace-search). A file that is missing, outside the
project, inside `.git`, not UTF-8 text, or holding text that looks like a secret
is not opened, and the reply receives the reason. A result says that the file is
open, or why it is not. It never holds the file's text.

The Round pane shows one thing at a time: the document, a Round, or the new round
draft. Showing one leaves the other two as they were, including text, caret and
scroll position. While a Round or the draft is showing, a row above the Round's
status names the document and offers **Open**. Opening a document never replaces a
draft that is showing. A draft Sidekick writes while the document is showing waits
beside **+ New Round** as **Draft**. Submitting shows the new Round.

```text
  docs/release.md  Edited
────────────────────────────────────────
  3 Check that every test has passed and
    that the changelog names each change.

Copy link  Copy #L3  Undo  Redo
Format  Save  Close
────────────────────────────────────────
● Round 2  git status --short        14s
 + New Round  Draft         Pause   Stop
```

Typing, erasing, selecting and copying work as they do in the draft. In the
document a click also places the caret, and Shift with an arrow, Home or End
selects as the caret moves. **Undo** takes back one word, one erased
run or one replaced selection, and **Redo** puts it back. A new edit ends what
Redo can put back. Loading the file again ends both. The history is kept while
the document is open.

**Format**, between **Redo** and **Save**, indents the whole document by the
[formatting rules](formatter-spec.md) of `xmd fmt`. It is one ordinary edit: the
document becomes **Edited**, nothing is written to disk, and one **Undo**
restores the text and the caret. The caret and each end of the selection stay on
the characters they were beside, the first visible line stays first, and focus
stays where it was. A document that is formatted already does not change: it does
not become **Edited**, and **Undo** and **Redo** hold what they held. A document
that cannot be formatted keeps its text and its history, and the reason and place
stand above the buttons, on as many rows as they need, until the next edit:

```text
Format: Incomplete XMD element <Prompt>
at 9:1
```

**Format** is unavailable while the document is empty. Typing, **Save** and
Sidekick's changes never format the document. While Sidekick works on a passage,
Format is like any other edit: indenting other lines carries the passage with
them, and changing the passage itself leads to the choice between the two
versions.

**Save** writes the file and is available while the document is **Edited**.
Typing, formatting, undo, redo and Sidekick edits change only the live document.
The editor writes the file only when the person chooses to save.
A file whose lines all end in CRLF keeps those endings.
The file also keeps its read, write and execute permissions, so a script stays
executable.
Save compares the file with the text last read from or written to it. If they
differ, the file stays untouched and the editor offers `× Changed on disk`
with **Cancel**, **Reload**, and **Overwrite**. Reload replaces the document
buffer with the on-disk text. If the file was deleted, the editor offers
`× Deleted on disk` with **Cancel** and **Save**. Typing after a disk conflict
resumes editing. Other save failures report their reason and leave the buffer
**Edited**.

**Save** writes the text it captured when it began. Edits accepted during
the write keep their text and undo history, even if they restore the previous
saved copy. The file watcher waits for the save outcome before applying a
reload. On success the editor compares the live text with the text just written.
On failure the previous saved copy still applies. In either case the editor
keeps any remaining difference as **Edited** and preserves it for recovery.

When the open file changes on disk and the document holds no unsaved edits, the
document takes the new text and keeps its caret. Unsaved edits are never replaced
that way.

**Close** closes a saved document at once and shows the selected Round.
Leaving a document with unsaved text asks `Save changes?` with **Cancel**,
**Save**, and **Discard**. Save writes before leaving. Discard leaves without
writing. A failed save leaves the current document open.

A draft or file confirmation uses the action row, with the question at the
left and answers at the right. If they cannot fit together, put the question
on the row above. The editor stays visible. **Cancel** comes first and starts
focused. Cancel and Escape return to editing with the same text, caret, and
scroll position. Clicking the text cancels and moves the caret to where the
person clicked. A repeated Enter reaches Cancel. Ignore the second click of
a double-click on the initiating action, including when the action row places
an answer at the same position. **Discard**, **Reload**, and **Overwrite**
are red. **Save** is cyan.

One document is open at a time. A reply that opens another replaces a saved one.
With unsaved edits, the reply asks the person through an ordinary
[Sidekick question](#the-form-language-a-question-is-drawn-in): **Not now** keeps
the document, **Discard** opens the other file, and **Save and open** saves first.
A save that fails leaves the document open and the other file unopened. The reply
receives what the person chose. Stop withdraws the question and changes nothing.
Opening the file that is already open keeps its unsaved edits.

Unsaved edits are kept privately inside the session workspace (`editor-unsaved.json`)
rather than in the project file, and are never exposed through `REPL.File.Read`,
`REPL.Search`, `REPL.AssetDir`, `REPL.ComponentDir` or ordinary Round file reads.
Each snapshot stores the project-relative path, buffer text, caret and selection,
line-ending disposition, and the SHA-256 digest of the last saved on-disk bytes.
Checkpoints write atomically within about a second even while typing continues,
flush on exit, and persist dirty Sidekick patches immediately. Saving, reloading,
closing without saving, discarding for another file, or editing back to the saved
text removes the kept copy; serialized publication and pre-rename staleness checks
prevent an in-flight checkpoint from restoring a removed or superseded copy, and
cancellation removes incomplete temporary files.

Leaving the REPL asks no extra confirmation. While unsaved edits exist, the
**Exit REPL** panel names the unsaved file and notes that edits remain available
on reopen, and the terminal repeats that line above the reopen command. Reopening
the session restores the unsaved document, marked **Edited**, with its caret in
place and no undo or redo history. If the project file changed or was deleted on
disk meanwhile, the person's text stays, the editor reports the disk change or
deletion, and **Save** offers the ordinary disk-conflict choices. Leaving
with a clean document keeps no recovery file and reopening opens no document.

A retained REPL location can directly address a project document on the `entries`
surface with `?document=<encoded-path>` and an optional `#L<line>` fragment:

```text
xmd://repl/<execution>/entries?document=docs%2Frelease.md
xmd://repl/<execution>/entries?document=docs%2Frelease.md#L42
```

Canonical encoding percent-encodes `/` and reserved characters in `document`
(such as `docs%2Frelease.md`) and writes `document` after every earlier query
member so locations without `document` keep their exact canonical spelling.
Fragments are admitted only when `document` is present and must match `#L`
followed by a positive one-based decimal source line number with no leading
zeros. Non-document routes still refuse every fragment, and document routes
refuse malformed anchors, the `sessions` surface, and frozen history positions
(`at=` or `inspect`). Opening a document route is a narrowly scoped route
intent: once applied on open, ordinary navigation, freezing history, and clean
exit follow their existing route and recovery rules, and `--attach` continues
to refuse cold locations while attached UIs share the live child's open
document.

Opening a document route validates the path under the same project access,
UTF-8, and secret rules as `<Editor.Open>`, opens or reveals the document in
Rounds (including at 72×20), and places the caret and viewport at the start of
the requested one-based source line independent of soft wrap. A same-file link
operates directly on the open live buffer (including recovered unsaved edits)
without reloading from disk. When another document holds unsaved edits (or a
queued change), a different-file link validates the target first
and asks in the editor's action row. Unsaved text uses **Cancel**, **Save**,
and **Discard**. A clean document with a queued request offers **Open anyway**.
A save conflict enters the ordinary disk-conflict flow and leaves the requested
file unopened. An inaccessible file leaves the session and any open dirty
buffer untouched and reports the refusal reason as a notice. An unavailable
line number opens or reveals the document non-destructively, leaves existing
edits and caret intact, and reports the document's line count as a notice.

While the document's ordinary controls are shown, **Copy link** and
**Copy #L<n>** (naming the caret's current one-based source line independent of
soft wrap, in a button as wide for every line of the document) stand beside
**Undo**, **Redo**, **Format**, **Save**, and **Close** in the document control
region, reachable by keyboard and pointer. Activating either
writes the canonical document or line address through the clipboard boundary
and shows the ordinary confirmed-copy receipt only on a confirmed host write.
Copied document addresses carry only the execution identifier, `entries`, the
percent-encoded project path, and optional `#L<n>` — never document text,
private recovery data, or a Round draft.

One blank row stands above an open document's text and one below it, at 160×36 and
at 120×30. At 72×20 the text takes those rows too. They stay blank while the text
scrolls.

An open document is highlighted as a Round draft is, except for its fences: the
lines that open and close one are grey, and the code between them has the
ordinary text colour. Inline code keeps the code colour. A Round draft and a
Source reading keep the code colour for a whole fence.

While a document is open, each Sidekick turn receives its path and whether it
holds unsaved edits. A Sidekick reply reads the live buffer with
`<Editor path="docs/release.md" />` and receives `{ path, text, saved }`. The
read enforces the same UTF-8 and secret checks as `Editor.Open` and refuses if
the named file is not open. Ordinary `REPL.File.Read`, `REPL.Search` and Round
file operations continue to read disk.

A Sidekick reply edits the open document with a paired `<Editor path="docs/release.md">`
carrying one fenced unified diff in the format shared with `File.Patch`.
Insertion-only hunks in a non-empty document require surrounding context; an
empty document admits an insertion hunk with no context lines. A stale diff or a
path that is not open refuses and leaves the buffer, undo history and disk
intact so Sidekick can read again and retry. A matching patch applies as one
undoable edit, preserves the caret and selection across unchanged text, and does
not coalesce with typing before or after it.

A Sidekick patch stays in the editor even when the document was saved before
the patch. While the resulting text differs from the saved copy, the editor
shows **Edited** and the reply receives
`{ path, saved: false, lines, notice: "In the editor, not saved." }`.
While **Save** is writing different text, a patch that restores the previous
saved copy also reports `saved: false` with the same notice. Otherwise,
restoring the saved copy clears **Edited** and reports `saved: true` without
writing the file. A patch that changes nothing preserves the save state.
If the file changes or disappears before the person saves, **Save** offers the
ordinary conflict choices. Undoing the patch back to no unsaved edits loads
the newer file if one exists.

Both `<Editor />` and paired `<Editor>` record
durable outcomes so replay returns the recorded result without re-reading or
re-applying. Ordinary entries have no `Editor` declaration.

Selecting text in an open document offers **Change** and **Ask**. Selecting never moves
a line: every line and line number keeps its screen row while the selection
changes, when it is finished and while the buttons are shown. While the pointer
drags, only the highlight is drawn. On release the buttons stand side by side over
the first cells of the row under the passage, whether that row holds text or is
blank, and the rest of that row stays readable. One blank cell separates them,
and no covered text shows through it. **Change** has a cyan label, as
**Submit** has. A keyboard selection offers them once the selection has stood
still for a quarter of a second, or at the next key that does not extend it. When
the passage ends on or after the last visible row, the buttons stand in the blank
row under the text. At 72×20 there is no blank row, so they stand at the right end
of that last row, over the passage. They never take a row and never cover the
document's own buttons.

`Tab` goes from the text to **Change**, then **Ask**, then the document's own
buttons, and `Shift+Tab` goes back the same way. Pressing either with the
pointer or `Enter` keeps the selection. Clicking elsewhere in the text clears
the selection and both buttons.

```text
 16 In order to make sure that the release is
 17 ready to go out, you should first check that
 18  Change   Ask  have passed, and then also
 19 check that the changelog has been updated.
```

Activating **Change** opens an instruction box beneath the passage's final
visual row, above any following document text, instead of Sidekick's message box.
The box is as wide as the text and holds one row, which scrolls sideways when the
instruction is longer. Its edge takes the focus colour while it holds focus, and
it reads `What should change?` while it is empty. **Cancel** and **Change** stand
beneath its right edge. The lines below move down once, and the document's own
buttons stay where they are at every size.

```text
 16 In order to make sure that the release is
 17 ready to go out, you should first check that
    ┌──────────────────────────────────────────┐
    │ Make this more concise                   │
    └──────────────────────────────────────────┘
                                 Cancel    Change
 18
```

`Enter` in the box or **Change** submits the instruction. `Tab` goes from the box to
**Cancel**, and the arrows move between it and **Change**, which is unavailable
while the box is empty. `Escape` or **Cancel** closes the box without sending and
keeps the selection. While less than the whole box fits at the bottom of the
pane, its text stands without the edge. One passage request is active per open document at a time, and its
outbound selected text is screened under the same secret disclosure rules as
file reads before joining Sidekick's queue.

Each passage request is one exchange in Sidekick's dispatch queue. The packaged
Markdown component `Editor.ChangeWithSidekick` writes the prompt from the document path,
selected lines, exact selected text and instruction, and decides what each reply
is worth. It expands as an ordinary named component, so Component middleware
installed in its execution can surround or refuse it. That execution is
transient and starts apart from the REPL's own components, middleware, bindings
and records. Its only effect is `<Sidekick.Prompt>`, private to the component,
which sends its rendered body and answers with the raw reply text. Files,
commands, HTTP and environment values are unavailable while it runs.

The template is admitted whole before it runs, and anything it does not need is
refused. It may write `<Let>`, `<Loop>`, `<If>`, `<Else>`,
`<Sidekick.Prompt>`, `<Sidekick.Text>`, `<SafeParse>`, `<Break>`, `<Fail>` and
`<Return>`, each with only its own props, and no executable block.
`<Sidekick.Text value={props.selection} />` inserts a string as literal text,
including braces and backslashes. Its optional `line` prop appends a newline
even if the value already ends in one. A binding is named by a quoted string.
An expression is data by Core's generated-expression grammar over the bindings
already made there, a declared prop, a parse result's `ok` or
`value.replacement`, `!` on one of those, or a counting binding with `+` or
`===` and a whole number. A malformed definition, a refused form, or a template
that returns without asking is a request error. It appears beneath the
instruction box before any message is sent.

The reply is one JSON object, `{"replacement":"..."}`. A reply that is not valid
JSON or does not match that shape asks the same conversation for a corrected
one, for at most three attempts in all. A correction belongs to the same
exchange: nothing waiting in the queue runs before it, Sidekick can still see its
earlier reply, and **Stop** ends it. The first valid reply ends the attempts. Its
decoded replacement goes to the editor exactly, including surrounding
whitespace, and an empty string deletes the passage.

Until the request settles, a bar stands beside the passage's line numbers, editing
elsewhere continues normally and shifts the anchor across unrelated edits, and
what the request is doing stands directly beneath the passage's final visual
row, above any following lines:

| State | Beneath the passage | Buttons | Bar |
| --- | --- | --- | --- |
| Queued | `◌ Waiting · 1 message ahead` | **Cancel** | cyan |
| Queue held | `◌ Held · Sidekick stopped`, or why it is held | **Cancel** | cyan |
| Sidekick is on it | `⠋ Changing · 4s` | **Stop** | cyan |
| Stopped | `■ Stopped. Your text is unchanged.` | **Try again**, **Dismiss** | grey |
| Failed | `× Sidekick couldn't reply. Your text is unchanged.`, then the reason | **Try again**, **Dismiss** | red |
| The passage changed first | `You changed these lines while Sidekick was working. Its version:` | **Keep mine**, **Use Sidekick's** | amber |

The count is of the messages Sidekick finishes first, including the one it is on,
and falls as they finish. The time is counted from when Sidekick starts on the
request, over every turn it takes, and changes once a second. Both share one row
with their button and drop words rather than take another, so a new count or time
moves no line of the document. Any other status shares its row with the buttons
where they fit and otherwise wraps above them. A reason takes at most four rows, and
one that says more ends in `…`.

**Try again** opens the instruction box with the same instruction and sends
nothing until the person submits. The request is then about the passage's text as it
is now, including edits made to it since. It is unavailable once that text is
deleted. It is always the person's own new request: whatever a request does by
itself before it settles is still `Changing`. **Dismiss** removes the status
and the bar.

Source line
numbers stay intact on lines below the inserted rows, pointer clicks and drags
below the inserted rows map to the shifted text, and scrolling the anchored
passage offscreen clips the inline block and its targets cleanly. Switching to a
Round, the draft, a close prompt, or another narrow tab removes the document
input targets without cancelling the request; returning shows its current
status.

Passage replies are never previewed or evaluated as generated XMD, and
replacement text stays literal, including XMD tags and Markdown fences. Chat
shows the instruction with the document path and lines, then
`Edit returned to the editor.` The prompt around them, the selected text, replies,
correction requests and the replacement stay out of chat, though the exchange's
own records keep them. When every attempt is invalid, or the decoded replacement
holds text that looks like a secret, the document is unchanged, the error shows
with **Try again** and **Dismiss**, and no Sidekick actions run. Chat offers no **Retry** for a
passage request, because a retry there could not return its edit to the editor.

**Ask** opens the same inline box with `What do you want to know?` and an **Ask**
submit button. It uses `Editor.AskSidekick` to render the question, path, line
range, and exact live selection after screening the selected text. The template
can render text and literal props, with no capability to send or edit. The host
sends that prompt through the ordinary Sidekick queue. The queue and chat show
the question and source location. They omit the selected text and prompt wording.
Chat **Retry** resends the original prompt and answer-only policy, including the
same selection snapshot. A queued question retains both forms if the session
saves its queue on exit.

On submission the box closes and focus goes to the current chat's composer,
leaving an older chat if one was being read. At 72×20 the Sidekick view opens.
At wider sizes the document stays open, and once it has focus again a resize to
72×20 shows it rather than Sidekick. A question
that fails before its turn starts shows the reason in Sidekick, as an ordinary
message does. The document keeps the selection and offers its
two actions when visible again. No editor status, line mark, edit, or Undo step
is created. The answer renders in chat with the ordinary reply rules for reads.
Generated writes are refused for the question and its automatic follow-ups. A
later ordinary chat message can ask for a patch through the usual workflow.
While a change is queued or running, neither inline action is offered for a new
selection.

When a reply returns and the anchored passage is unchanged, the replacement
applies as one undoable live-buffer edit that marks the document **Edited** and
is written to disk only when the person activates **Save**. One **Undo**
restores the original passage without coalescing with surrounding typing. If
edits overlapped the anchored passage while Sidekick worked, the person's text
stays intact and Sidekick's complete literal replacement—preserving leading,
trailing, and blank lines and wrapping long lines—appears directly beneath the
anchored passage's final visual row, above any following document text, with
**Keep mine** and **Use Sidekick's**. When a conflict proposal is taller than
the document pane, `↓ more`, `↑ earlier` or `↑↓` says where the rest is, and
**Earlier** and **More** traverse the proposal lazily while
keeping **Keep mine** and **Use Sidekick's** reachable. Closing, reloading, or
switching documents cancels or ignores any in-flight passage request so a reply
never applies to another document. Opening another file with `<Editor.Open>`
while a passage request is queued asks even when the document is clean; **Not
now** keeps the document and lets the queued request run next, while opening
another file drops it and records its wording as not sent.

### What Sidekick changed

A passage replacement, **Use Sidekick's** and a matching patch each mark what they
changed: a green bar stands beside the changed line numbers, on every row those
lines take, and one row above the document's buttons names the lines.

```text
 15
 16▎Check that all tests pass and the changelog
 17▎is up to date.
 18

Sidekick changed lines 16–17
```

Where Sidekick only deleted whole lines, no new text is left to mark. The gutter
then shows a short green edge where they were: `▔` at the top of the line that
follows them, or `▁` under the last line when none follows. The row reads
`Sidekick deleted text before line 17`, `… after line 16`, or `Sidekick deleted
all the text`. A line that lost only part of its text counts as changed. Several
changes are named together, as in `Sidekick changed lines 3, 16–17`, and a later
one moves or replaces the marks of an earlier one with the text it changed.

The marks and their row go at the person's next edit, including **Undo**,
**Redo** and a **Format** that changes the text, or when they press **Save**.
Moving the caret, scrolling and a Format that changes nothing or fails keep
the marks. A message about the
last action takes that row while it stands, and the bars remain. Loading the
file again starts without marks, and they are not kept with unsaved edits.

## Sidekick's loop

An XMD document decides what Sidekick does with each message.
[The conversation loop](#the-conversation-loop) says what that document can do. This
section says which file it is, how a person changes it while the REPL runs, and what
happens when it cannot run.

### The file in use

A session uses the packaged document, or the file
[`--sidekick-loop`](#the-command-line-and-the-order-it-is-read-in) names. The first
save of a changed default selects the file it was saved to. A project file is never
used because of its name or its place, and the session keeps no copy, so a later
launch names the file again.

When a file is selected, the command printed on exit includes
`--sidekick-loop` and the selected file’s absolute path as one shell-quoted
argument. This includes a file selected by the first Save. Running the command
from another directory selects the same file. With no file selected the command
omits the option. The `xmd:` location never carries the loop selection.

The REPL watches the selected file as it watches the
[bundled checklist](#editing-the-bundled-todo-list), including one an editor replaces
with a rename and one named through a link. When the link is pointed at another file, the REPL
watches that one instead. It also reads the file every two seconds, because a sandbox or
a network drive can report no change, and before it takes each message. Every change of
the file that can run is used, whoever wrote it: the person, another program or
Sidekick's own tools. Text that is only in the editor is not used.

| The file | What happens |
| --- | --- |
| holds the same text | nothing |
| holds a new program that can run, while Sidekick is idle | it replaces the running document at once |
| holds a new program that can run, during an exchange | the exchange finishes with the document it began with, including a Round it submitted and the turn for that Round's result; the new program then replaces it before the next message is taken |
| changes several times during an exchange | only the last one that can run is used |
| cannot run, is missing or cannot be read | the running document stays, and the reason is shown |

Replacing ends the running document and waits until everything it held is released.
Then the new one starts from its beginning, so its setup runs once. Before the first
message of a REPL no document is running, and a change starts nothing. **Stop
Sidekick** ends the document with the exchange, and the next message uses the new
program.

Stop sends no message again. A person's message that was neither saved in the chat nor
given to an agent, because the document was still setting up or had not reached its
Prompt, returns to the front of the queue, and goes on only with
[**Start Sidekick**](#stop-and-start-sidekick). A message from an ACP attachment ends as cancelled
instead. When the message is being written to the history, Stop waits until the write
ends. If the write succeeded, the message counts as saved.

Whether a program can run is checked without running it. A program with an unknown
component, invalid syntax or text that secret detection refuses cannot run.

### Opening and changing it

`↻ Loop` stands after the settings button and opens the loop in the
[document editor](#editing-a-project-document), where everything said there about
text, selections, co-editing, **Undo**, **Format**, disk conflicts and unsaved edits
applies. Because the person asked for it, focus goes to the text. Opening it over a
document with unsaved changes asks as any other document does.

The button and the heading say which loop is in use: `↻ Loop` and a grey `Default`
for the packaged text, or a violet `✎ Loop` and `Customized` for any other. The button
is named `Loop, default` or `Loop, customized`. Each icon takes one cell.
When the controls do not fit, the icon stands alone. Switching revisions keeps
the neighboring controls in place. A loop that is only edited, or saved
and not yet in use, changes neither.

```text
  Sidekick loop  Customized  Edited
────────────────────────────────────────
  1 <Loop>
  2   <Sidekick.NextMessage as="input" />

Saved. Starts after this message.

                        Restore default

           Undo  Redo  Format  Save  Close
```

These things differ from a project document:

- The heading reads `Sidekick loop`, and a request about a selection is named
  `Sidekick loop, line 7`. There is no **Copy link** or **Copy #L**.
- While the packaged document is selected, **Save** asks `Save the loop as` with
  `sidekick-loop.md` filled in. The path is relative to the project directory or
  absolute, and missing directories are made. A file that is there, even one another
  program creates during the save, is replaced only after `Replace sidekick-loop.md?`.
  A path that cannot be written keeps the question
  and says why. **Cancel** writes nothing, selects nothing and keeps the edit.
- Once a file is selected, **Save** writes that file, including one outside the
  project.
- **Restore default** puts the packaged text in the editor as one edit, which **Undo**
  takes back. It is there once a customized loop is saved, and dimmed while the text
  already is the default. The selected file and the loop in use change only on
  **Save**.
- Sidekick names the loop `sidekick:loop` in `<Editor.Open>` and `<Editor>`. Its
  change always stays **Edited** until the person presses **Save**.

The line above the buttons says what the saved file does:

| Line | When |
| --- | --- |
| `Saved. Starts after this message.` | an exchange is still running |
| `× Saved, but not used. Line 4: …` | the editor saved a program that cannot run |
| `× Changed on disk, but not used. Line 4: …` | another program wrote one that cannot run |
| `× The loop file does not exist. The loop in use stays.` | the file is missing or cannot be read |
| `× Loop stopped. Line 4: …` | the loop in use [stopped](#a-loop-that-stops) |

A line that starts with `×` is red, and so is the number of the line it names. The
notice wraps rather than losing its reason. An unsaved edit hides it.

### A loop that stops

A step can fail while the document sets up, or after it takes a message and before
anything of that message is sent to an agent. The document then ends, and everything
it held is released. The message returns to the front of the queue, unsent. The chat
says why:

```text
[S] × Loop stopped
    Line 5: Command failed (exit 3): no database

     Retry   Open loop
```

What a loop's commands print is not shown. A command that fails gives its error output
as the reason, and the history keeps every command's result.

The loop stays stopped until the person presses **Retry**, or the file holds a
different program that can run. New messages wait in the queue and start nothing, so
no setup step repeats because of a message. **Retry** starts the same program from its
beginning, which repeats its setup, also when the document had already taken the
message and after reopening. When a program starts, the waiting messages go on
in order. The editor and the watch keep working, and **Change** and **Ask** pass the
messages that wait, so Sidekick can help repair the loop.

[**Start Sidekick**](#stop-and-start-sidekick) releases a stopped Sidekick's queue and
does not start a stopped loop. The message it takes goes on when the loop starts. While
feedback receipt is unknown, that message ends the interrupted exchange, so **Change**
and **Ask** wait behind it. When the loop stops after that message's recovery decision
was saved, the message returns with it: the loop's next start uses the same decision
once, and asks for no second Start.

The history keeps each stop with its reason. Reopening with the same source shows the
stopped loop and runs nothing. Reopening with another source starts that one with the
next message.

A document that ends without asking for a message stops in the same way. One that fails
after its message was sent does not: the message reports the error, and the next
message [continues the run](#the-conversation-loop). Until then the chat gives the whole
reason under `× Loop step failed`, with **Open loop** and no **Retry**. A changed loop
that comes into use removes it too:

```text
[S] × Loop step failed
    Line 13: Command failed (exit 3): not approved

     Open loop
```

In both cases the line is that of the step that failed, an element or a code block, and
not of a `<Loop>` or another element around it. This also holds for a step in a `<Spawn>`,
whatever the steps beside it do.

## Testing session components

After ordinary File entries create a component and its companion test, a
Sidekick response requests real tests explicitly:

```xmd
<REPL.Test path="components/Greeting.test.md" as="tests" />
<Output><Json value={tests} /></Output>
```

`REPL.Test` is a self-closing write control. Its only required prop is `path`;
ordinary `as` capture is optional. A directory target such as `components`
discovers `**/*.test.md` recursively, deduplicates documents and executes them
in normalized relative-path code-point order. Both target forms preserve the
finalized REPL component selection: configured directories, session components,
then registered defaults. They do not promote the document or target directory
as the CLI directory test command does.

Targets resolve against the paired session workspace, including inside a
response Dir. Empty, absolute and lexically escaping paths refuse before
execution. Literal `#` and `%` belong to the filename. A missing selected file
is an execution failure. Discovery failure before any document starts gives
control-refusal feedback with its diagnostic and no completed report.

A completed request returns this detached JSON-compatible value, and designated
feedback retains the same value whether or not it was captured:

```ts
{
  path: string,
  status: "passed" | "failed" | "no-tests",
  documents: [{
    path: string,
    status: "passed" | "failed" | "no-tests",
    tests: TestResult[],
    error: null | { name: string, message: string },
    report: string
  }]
}
```

The top-level path preserves the requested spelling; document paths are
normalized session-relative paths, including `components/`. Tests are actual
Testing results: status `pass` or `fail`, source location, optional name and
optional structured error with kind, full message and optional actual/expected
values. Output is drained independently and partial rendering survives document
failure. A successful execution has error null; otherwise the actual failure's
name and full message remain. No outcome is inferred from report text.

A document passes only after successful execution with reached tests. An
otherwise valid zero-test execution is `no-tests` with its genuine testing-policy
diagnostic. Parse or runtime failure before the first Test is `failed`, including
when there are no results. An empty explicit Testing boundary is still
`no-tests`. A suite passes only when every document passes; an empty selection
or all no-tests documents is `no-tests`; every other combination is `failed`.
Ordinary document failure allows later documents to run. Cancellation, refusal,
persistence, Files infrastructure, disclosure and owning-cleanup failures
produce no completed report and retain their authoritative failure paths.

Each document has a fresh execution scope and real useTesting session under
the clean command host, with its providers, immutable declarations and selected
TypeScript loader. Entry and response bindings or registrations are not copied.
Document cleanup joins before the next document starts. Nested Execution uses
the existing testing host. Testing grants no permission and adds no terminal
writer, pane or automatic chat summary. Only explicit Output publishes chat.

The root admits testing only when no entry reservation or active test exists
and the session is ready. Its test slot is acquired without suspension before
discovery and held through suite cleanup. Person Run, Sidekick Submit and a
second test refuse during this interval, including cancellation cleanup. A test
also refuses while an entry is preparing, executing, paused or tearing down.
Refusal queues nothing, preserves the draft and appends no entry.

The response owns testing. Stop cancels and joins its test work before releasing
the slot; Exit likewise joins it before shutdown completes. An already admitted
ordinary entry remains session-owned and survives Sidekick Stop. Completed
reports remain retained facts after source changes or removal. Reopening and
inspection execute no test, provider or component. An unmatched test intent is
unknown work; only a new explicit REPL.Test starts another run.

Read Guide.Entries for the executable create, test, fail, fix, retest and reuse
sequence. File availability follows actual File outcomes, not entry completion
alone.

## One live journey

Run `xmd repl`. The screen shows **+ New Round**, a Sessions list that says it is
empty, a Rounds view with nothing in it yet, and a location of the form
`xmd://repl/<execution>/entries` — the execution already exists, as an empty history
file, before you have typed anything.

Activate **+ New Round**, type or paste one XMD entry, then press Tab twice and Enter
to activate **Submit**. What was in the draft is now the
entry, and an admitted entry is immutable. The run begins, and the screen fills
in as it goes — the scopes the entry admitted, the bindings its `eval` blocks
published, the source a generated fragment produced before that fragment was
admitted, and each line the document rendered.

Open the next draft. It is always the *next* entry's, so it goes on taking
keystrokes while this entry runs and while you are reading an earlier position:
an admitted entry is immutable, so there is never one those keystrokes could be
editing. Activate Send before the entry ahead of it is done and the REPL says so, and
what you typed stays exactly as you typed it, character for character. When that
entry has both settled and finished coming down, the same draft becomes the next
entry — and only then does it leave the input and the location.

When the entry asks a question, the row above the Round's actions says it is
waiting for an answer, and **Answer** appears at the right end of
[the timeline](#choosing-a-round-from-the-timeline). Focus,
the route, the draft and the Sessions filter stay where they were. A question
opens only when somebody activates **Answer**, with Enter or a pointer. The
question's drawer then opens in the Round pane: the whole message, and then
every field the schema declares, with its title, its description, whether it
is required, and exactly the values it will accept. All of that is one ordered
whole, and it is that whole — not the message alone — that scrolls when it is
taller than the drawer. Wheel input and the Content paging keys reach the rest.
The title, Submit and Close stay outside the moving content, so every field and
offered value remains reachable while the submission and closing actions stay
visible.

A field that offers values is answered only by choosing one of them. Each value
has its own row, `◉` before the chosen one and `○` before the others, and there
is no line to type a value into. Enter or a click on a value chooses it and sends
nothing. [Focus](#what-the-emphasis-says) marks a row with the blue fill and a
cyan edge, and the filled circle, in cyan, marks the choice, on one row or on
two. A value without focus has the drawer's own surface. Choosing the chosen value again lets an optional
field go, which leaves it unanswered; a field that is required, always or by what
another field now holds, keeps its choice. A protected field that offers values
shows `********` after its name once it has one, and marks none of them. Any other
field has a line for its text, and a protected one shows `********` there. Enter
on such a line, or activating the button that submits, offers the whole object.

The drawer's first row names who asks, **Round 12 asks**, in bold bright text with
a filled **Close** at its end, and a rule in the panes' edge colour runs under it
across the pane. The schema's own title, when it has one that is not the message,
is the first line of the form in bold. Every field then has the same order, with a
blank row before it and one left edge for all of it:

- its name in bold, followed by **Required** in grey while it has to be answered;
- its description in grey, on as many rows as it needs;
- its values, or its line;
- what the last attempt was told is wrong with it.

A line for text is one filled row, 29 cells wide, that starts with a coloured edge:
grey, cyan while it has focus, and red once its answer was refused, with focus or
without. A longer answer makes the row wider, up to the pane's width. Focus on it
is that edge and the caret, and its fill stays.

An error is `×` and its sentence in red, and a sentence that needs more rows
continues under its own first word. One about no field of the form comes after the
last field. While any are shown, the row of the buttons starts with how many there
are to fix, as in `× 2 to fix`, because the fields scroll and that row does not.
An arrow that moves to a line or a value brings the error right under it into view
as well.

The button that submits is filled, names who asks, **Submit to Round 12**, in cyan
until it has focus, and is at the end of the drawer's last row, with a blank row above that one.

The answer is recorded, and what the document renders after it changes because
of the recorded answer rather than because of anything this process remembered.
An answer the schema
rejects keeps the question open and says what is wrong with it, under the field
it belongs to; a required field that was left out has its message under it too.
Editing a field clears that field's own error and no other.
Escape and **Close** hide the drawer and keep the question pending. Ordinary
draft values are kept, and each password is cleared with its error. **Answer** in
the timeline reopens the same question. An answer the schema accepts ends
the question, and the drawer goes with it: it leaves the screen and it leaves the
location, because a URL naming a drawer nothing mounts describes a view nobody can
be shown. A question that disappears some other way — teardown, or a settlement
elsewhere — takes its drawer with it in the same way, and nothing becomes an
answer, because none was given.

<a id="a-question-asked-with-fields"></a>

**A question asked with fields.** A Round may ask with
[fields](executable-mdx-spec.md#asking-with-fields) in place of a schema. Its
question opens from **Answer** in the same drawer, which shows the author's
fields in their order: the label as the field's name, **Required**, the help, and
the control. It shows the fields themselves and reads nothing from the schema
derived from them.

| Field | Control |
| --- | --- |
| Text, number | A line |
| Password | A line showing one `•` for each character |
| Choice | One row for each item, showing its label. `◉` marks the chosen one |
| Checkbox | One row, `☐` or `☑` and the label. It never says **Required** |

What differs from a schema's form in the same drawer is this:

| Act | What happens |
| --- | --- |
| Enter on a line or a checkbox | Goes to the next field, or from the last one to the button that submits. It changes and submits nothing |
| Enter on an item | Chooses it, then goes on in the same way |
| Space on an item or a checkbox | Chooses the item, or checks or unchecks the box, and stays there |
| Clicking an item or a checkbox | Moves focus there. The item is chosen and the checkbox changes |
| Leaving a field | Checks nothing |
| Activating **Submit to Round 12** | Checks every field and, when all of them hold, sends the answer |
| Leaving the drawer in any other way | Clears each password with its caret and its error, as Escape and **Close** do. It is typed again when the form is opened again |

Keys typed straight after Enter go to the field Enter went to, even when they
arrive together, so a password is never typed into the field before it.

Alt+Up and Alt+Down go to the next line, item or checkbox, and Tab goes to the
buttons, as [everywhere in the REPL](#move-between-regions-and-edit-within-them).

A number is kept as the text it was typed as, and is a number only in the answer
Core accepted. A refused Submit leaves the same question waiting with every value,
puts each error under its field, and moves focus to the first field in error,
scrolled into view with its name and its error where they fit. The form has no
cancel: the Round's **Stop** ends the question with the Round.

An answer that was accepted is recorded once. Reopening the location of a Round that
has not settled uses the recorded answer and does not ask that question again. A
password was never recorded, so a question that held one is asked again for the
passwords alone, with the recorded answers shown above them.

A question a Sidekick reply asks with fields has the same controls and keys in
[its form in the chat](#the-sidekicks-question). One a child REPL's Round or Sidekick
asks is shown in the attached UI, and to an ACP client
[as a typed form](acp-client-spec.md#the-cli-sidekick-attachment-as-an-acp-backend).

The drawer takes the Round pane from its heading down to the row that names the
Round at work, so that row, Pause, Stop and the other panes stay in view. At
72×20 it takes every row between the top bar and the timeline. While a new Round
is being written it stands in the editor's place, and the draft waits behind it:
an accepted answer, Close and Escape each bring the editor back with focus, and
with its text, caret and scroll as they were. None of them submits or discards
the draft. **Answer** is not on the screen while the Round's question is open. While the
Sidekick asks too, this drawer can stand [beside its form](#the-sidekicks-question).

A question belongs to the entry that is asking it, which is read on the Rounds
surface. Activating **Answer** therefore goes to that surface, selects the
entry still running, and leaves the draft and the Sessions filter where they
were — so a question is reachable from either surface without the screen moving
on its own first. A location naming that drawer beside Sessions, beside an earlier
history position, or beside an entry that has already settled is refused.

Open **XMD REPL**, at the upper left, and press Enter on **Exit REPL** to leave.
The button is on the screen in every state — while an entry runs, while a
question or a request waits, and while an earlier position is being read — and
while a drawer is open it belongs to that drawer, so it is reachable without
reaching past the modal. See [the frame's upper-left corner](#the-upper-left-corner).
Leaving is lifecycle and nothing else:
it answers no question, decides no permission request, and appends no close, no
cancellation and no audit. An entry whose root never closed stays unfinished,
because that is what it is. The command cancels and joins everything it owns,
gives the terminal back once, prints what reopens the location it was at — minus
the drawers only a running process could have mounted, so what it prints is a
location a second process can be handed — and exits zero.

Press Enter on **Pause** to stop expansion at its next boundary. **Resume**
stands in its place only while a continuation is actually held — not while a
pause is still being taken — and releases the holds. Pausing cancels nothing:
the execution is suspended, not abandoned. The timeline reads an earlier Round
while the execution stays paused, and the newest number returns to that one.

Pause is offered from the moment Run reserves the next entry, which is before
that entry exists. Submitting validates the document first, and validating reads
the definition of every component it names — so there is a window, as long as a
disk or an import takes, in which the person has pressed Run and nothing is
running yet. The control is there throughout it, and activating it asks that
this exact entry stop before it expands anything.

Pause sits beside **Stop** in the Round's action row, and is one control: the
same key, in the same place, whichever word it shows. What expansion is doing is
said on the row above, which is neither a button nor a keyboard stop.

| the row above says | the control | what it means |
| --- | --- | --- |
| `● Round 2  preparing` | Pause | a submission is being prepared and nobody has asked it to stop |
| `‖ Round 2  Pausing…` | Pause, inactive | somebody has asked and nothing is held yet |
| `‖ Round 2  Paused` | Resume | a continuation is really held |

`Pausing…` is the same reading for a preparation and for a live walk that has
been asked and has not yet stopped, because it is the same situation. An
inactive Pause keeps focus, so the key that asked for the pause is the one that
resumes. The row stays in the colour this screen uses for waiting until the
Round resumes.

The request is applied when that entry is admitted, which is the earliest moment
a hold means anything. Starting an entry imports `__root__` before it expands
anything its author wrote, and retaining that import is what gives the entry its
position; the request is taken in the same transition that establishes it, so
the hold is in place before the first authored step and after the entry is
something a person can walk back to. An entry held ahead of its position would
be paused expansion above a history that says nothing was submitted.

So a Pause pressed during startup — after Run, after validation, while the
execution is being built — is still a request and not a hold. It waits for that
entry's admission exactly as one pressed during validation does, and until then
there is no continuation, so no Resume. The setup import is not an
authored expansion step: holding it would hold the very operation the position
comes from.

A pause request belongs to the one submission it was made against. It is in no
record and no location: a refusal, a withdrawal or closing the command discards
it, it cannot reach a later entry, and reopening a location restores no
preparation and starts no work. Pause asks and cancels nothing — neither the
preparation nor the entry — and asking twice asks for the same thing.

Preparation is not execution. A reserved entry is not running, paused, admitted
or settled; it adds no history position and no head state, and the rows around
the body keep their count throughout.

When the root settles, its recorded output is what the transcript shows, and the
screen stops asking for frames.

## Choosing a Round from the timeline

The timeline is the last row of the screen: the numbers of the admitted Rounds,
each followed by a glyph for its outcome. At every size a divider across the
screen stands on the row above it, with or without numbers. An empty cell follows
each glyph, whichever glyph it is. A Round that waits for an answer or a permission
has an amber `?`. The timeline has no heading. Its only other
control is **Answer**, while a Round waits for either. It stays on the screen at
every size while a new Round is being written, with the same numbers in the same places. With no Round at work the
numbers use the whole row, and the newest Round ends it on every page. While a
Round runs or is paused, the numbers leave the last nine cells of the row free and
the newest Round ends before them. **Answer** takes eight of those cells, one short
of the right edge, for as long as the Round has a question or a permission request
that is not on the screen. It is there in every view and while a new Round is being written, always in the same
place, and no number moves when it comes or goes. A frozen position does not offer
it.

**Answer** opens what the Round has waited on longest. When a question and a
permission request both wait, it opens the older one, and stays for the other when
that one is settled. While the permission drawer is open it holds the keys and the
pointer, so **Answer** for a waiting question works once that drawer closes. The mark, the row above the Round's actions and the
Sidekick conversation all name the one **Answer** opens.

Click a number, or focus it and press Enter, to open that Round's Source.
The newest number instead returns to the present: it opens the newest Round's own
reading, from an older Round and from a frozen position alike. The reading pane
names the Round and its status, the Transcript divider identifies the same Round,
and its position shows its number out of the current total where the title row has
[room for it](#source-and-output-on-the-title-row). Output reads
the same Round beside or below Source. Each reading keeps its own scroll. A newer Round can
finish while an older one is selected. The older reading keeps its address,
scroll and focus.

Numbers that do not fit the row are paged. Pages are fitted from the newest end,
so the oldest page is the one that may be short, and they depend only on the
Rounds and the width the numbers have — not on which Round is selected or
focused — so a number does not move between two clicks. `‹` and `›` beside the numbers move one
page older or newer and focus the adjacent number on it. They are pointer
targets; from the keyboard Left and Right walk the numbers one Round at a time
and cross onto the next page, which is drawn before focus lands on it. Every
earlier Round is reachable either way. Moving along the row or between pages
changes only which control has focus: the reading, its scroll and its reveal stay
as they were. New admissions advance the newest page while it is the one shown,
and a page a person browsed to stays where it is. A number the row cannot hold
whole is not drawn.

While [a document](#editing-a-project-document) or the new round draft stands in
the Round pane of a session with a document open, the number of the selected Round
shows that Round, and the text that stood there stays as it was. Otherwise
activating the number of the Round being read does nothing, by pointer or
keyboard, and neither does a second click on a number. The reading, its
scroll, focus and an open editor's text and caret stay as they are. Activating
another number reads that Round and keeps focus on the number. Before any Round is
admitted the timeline is blank and is skipped by the keyboard.

A Round records its nested components, file reads and return, and no control
lists them. A saved location whose `step` names one of those records opens what
it names in the Round pane, and one whose scopes name a nested component opens
that component. Returning from a step restores the Round's two readings,
and another Round's number leaves it too.

Activating another Round's number, by pointer or keyboard, also reveals that Round's
group in the Sessions or Transcript pane when that pane is visible, the newest
one included. A group is
its divider and every displayed row up to the next Round's divider. A
filtered Transcript group with no matching messages is its divider alone.

- A group already wholly visible keeps the pane's scroll position.
- A group that fits but is cut off at either edge scrolls only as far as it
  takes to show it whole.
- A group taller than the pane puts its divider on the first row of the
  scrollable section.
- A Round with no group in the visible tab leaves its scroll position and
  whether it follows new rows unchanged.

Focus stays on the number, and the active tab and exact-session filter stay as
they were. Every number stays on the row when focus moves elsewhere. The Round
being read is drawn selected, including while a saved step of it is read. A number's
glyph is its Round's outcome where the reading holds that Round; a frozen prefix
that ends before it shows the number alone. An open draft has no number and no
mark there. Only the visible tab moves. A pane that is not visible, the other tab and each tab's remembered row keep what
they held. A reveal that leaves the Transcript above its newest rows stops it
following them, as a scroll there would, so the revealed group stays in place
in later frames. One that leaves it at its newest rows follows them again.

The timeline is the Round chooser. On compact screens, Rounds in the view switcher returns to the Round pane.

## Entries: Rounds in admission order

Every entry this execution has admitted is a Round, numbered in the order it was
submitted. That order is what it is: an entry's place comes from when it was
admitted, so one that finished first, published first or failed cannot move
ahead of one submitted before it. The timeline shows each Round's outcome beside
its number, and the selected Round's heading names it.

Each entry has a stable key from that same order — `entry-1`, `entry-2`, and so
on — and it is the key a location names, so a link to what you are reading keeps
meaning it. The first entry's key and every marker spelling it ever had are
unchanged, so a location written before an execution could hold more than one
entry still opens on exactly what it always did.

A Round is selected from the timeline or by a location that names it, and a
finished Round's nested components by a location that names them. Selecting one
changes what you are reading and nothing else. The transcript becomes that entry's own, its scopes and
published values become the ones to inspect, and the entry you selected is part
of the location. Live execution, the draft, the history position, the Sessions
chronology, the Sessions filter and focus outside the timeline all stay where they
were — and output from the entry that is still running appears under that entry,
never under the settled one you are reading.

Entries run one at a time. There is no queue: a submission while one is running,
while one has settled but its work is still coming down, or while you are
reading an earlier position is refused, and refusing it starts nothing.

## What a later entry starts from

An XMD child reference can be published as eligible root JSON and selected in a
later entry. The nested XMD.Session capture does not export itself. Capture the
returned JSON at the entry root, for example:

```xmd
<Parse as="child" schema={{type:"object",properties:{sessionId:{type:"string"}},required:["sessionId"],additionalProperties:false}}>
<Agent name="xmd"><Session name="worker">
<XMD.Session as="started" /><Json value={started} />
</Session></Agent>
</Parse>
```

A later entry uses `<Agent name="xmd"><XMD.Session sessionId={child.sessionId}><Prompt>Continue.</Prompt></XMD.Session></Agent>`.
The object carries identity only. Completed-document output can restore that data;
selection, attachment and Shutdown still require the original live child. Capturing
it extends no lifetime and grants no foreign parent's shutdown authority.

The root values an earlier entry durably published are what the next one begins
with. For each name it is the last value any earlier entry retained, in Journal
order, and the values are the entry's own to change — they behave like values
authored earlier in the same environment, and a later export replaces one
through the ordinary rules.

A root `<Let>`, an ordinary component capture and an `eval` block's export all
reach the next entry. Writing

```xmd
<Let as="saved" value="alpha" />
```

is enough for the next entry to read `{saved}`, and the same is true of
`<Json value={{ answer: 42 }} as="saved" />`, of a Markdown component captured
with `as`, and of a `<Git.Commit as="commit" />` whose object id a later entry
consumes without committing again.

None of them is retained on its own. What the entry hands on is its **outcome**:
when the entry settles, the data its root holds is carried on the ordinary
result that settles it, and that is the one thing a later entry starts from. So
the question is never which construct wrote a name, or in what order — it is
what the root held when the entry finished.

That is also why the value that crosses is the value **as it stood then**,
rather than as it stood at the capture. The binding inside the entry is the
exact object the expression or the component produced, so the entry goes on
using it the way it always has; a change it makes to that object before it
settles is part of what the entry hands on, and a change made to a copy a later
entry received reaches nothing.

Initial bare bindings enter only through the trusted `executeInstalled()` input
exported from `@executablemd/core/host`, not ordinary `execute()`, Context,
component, middleware, document props or a durable-record input. Before any
installation or document code, core parses and name-validates the whole record
and recursively detaches its values. The recipient's copies remain ordinarily
mutable. The REPL derives the input exclusively from values durably retained
before that entry's admission, so replay derives it from the same retained bytes.

### Values that stay in the entry that made them

Explicit Entry Stop runs and joins authored Finally before retaining cancelled
Close. It skips Catch and joins an already-entered finalizer without restarting
it. Exit instead leaves an unentered logical finalizer pending and joins physical
resources. A finalizer entered on the ordinary forward path restores acknowledged
effects on continuation. Cleanup acknowledged without a terminal Close can leave
an unfinished history that refuses continuation before live body work; failed
append or cleanup is not successful Stop and admits no successor.


What crosses between entries is ordinary JSON data: text, numbers, `true`,
`false`, `null`, lists and plain objects of those. A function, a live handle, a
class instance, a cycle, a non-finite number and `undefined` are **entry-local**.
They bind exactly as they always have and stay usable for the rest of that
entry, and they are not converted into data, not kept alive past the entry, and
not published.

A name bound only to a value like that is simply absent from what the entry
hands on, which is not the same as clearing it — so the name keeps whichever
value an entry last settled under it:

```xmd
<Let as="saved" value="alpha" />
```

```xmd
<Handle as="saved" />
```

The second entry uses that handle. The third entry — and a cold reading of the
file — still reads `saved` as `"alpha"`, because the second entry's outcome
carried no `saved` to replace it with. A name only ever bound to a value like
that is absent from inheritance altogether: there is no removal, nothing is
deleted, and nothing warns.

What survives is what was retained. An entry that failed settles its entry and
hands on the root data its own failing outcome carried, because a failure is an
outcome.

A cancellation is not a result. An entry whose cancellation the file records
settles its entry too, but it carries no computed root data of its own: there
is no map on it, and none is reconstructed for it — whatever a cancelled run
had computed went with it rather than standing in for a result. What it does
not do is unretain the facts recorded before it. An `eval` export that entry
really made is a fact the file holds, and the entry after it inherits that
export exactly as it would from any other settled entry, while a capture the
entry reached and never recorded stays absent. Either way the next entry may
start.

"Nothing unretained crosses" is about outcomes, not about names. An entry that
mutated a value it inherited and never named again still hands the mutated
value on, because what its outcome carries is the root it actually had. What
does not cross is anything no outcome ever acknowledged — a value a running
entry holds, a value an entry that never settled computed, a value a discarded
result had. The reserved `props` namespace belongs to each entry's
own validated root and is never inherited.

An entry interrupted before its root closed is a different thing, and there are
two kinds of it.

**Left unfinished.** Exit, EOF, a terminal failure and the command's own
teardown end an entry without appending any outcome for it. The file holds no
close, so the entry is unfinished, and an unfinished entry permits no successor
— opening that execution can resume where its records stop, without repeating
the effects it already recorded. It can perform unrecorded work; it is not
passive inspection or a general repair. Inspect the exact entry through Source
and Journal first. A joined fatal refusal may leave this history unfinished;
Entry Stop then refuses because no task remains, and no successor is permitted.
In particular, reopening immutable source entering B does not replace the
session-owned repository A or resolve that repository refusal.

**Stopped.** An explicit Entry Stop is the other kind, and it is final. The
entry's own root retains a cancelled close before the entry is released, so the
entry has an outcome and is settled: what it had already completed stands, what
it had already printed stays where it was recorded, the retained exports it
published are inherited exactly as a settled entry's are, and no answer,
permission or result it was waiting on is invented for it. It is projected and
never resumed — reopening that execution reads it and runs nothing — and a
successor may be submitted once that terminal is retained **and** every
resource the stopped entry held has been released. A stop whose append or
cleanup failed is not a stop that succeeded: the session admits no successor
after one.

### A history written before captures were retained

A file whose entries were written before root captures were published is read
as it is. A completed entry there exposes the values it actually recorded, and
a capture it never recorded stays absent: nothing re-runs its source, repeats
an effect it already performed, or writes a value into it after the fact.

An entry such a file shows as unfinished simply continues. Nothing marks it and
there is no mode to continue in: its retained prefix is restored — its recorded
effects are not performed again — its remaining body runs, and the ordinary
outcome it settles carries the root data it then holds, including the captures
in the part that had never run. A file holding both kinds of entry is an
ordinary file, because the only difference between them is what their own
outcomes recorded.

What is refused is a history whose records say something this version cannot
read: an outcome carrying computed data it cannot parse, or a name no binding
could have. That is a refusal with nothing appended and no execution started,
and it is a different answer from an outcome that simply carries none.

This comes from the file and from nothing else, so a later entry begins from the
same values whether the earlier ones ran a moment ago in this process or were
read back cold from the journal.

### What a settled entry recorded about its instructions

An entry whose root settles with a document result may record, beside that
result's output and bindings, which of its own instructions returned and which
failed. Its document result keeps that record in an optional
`replInstructionOutcomes` member: version `1`, then the occurrences in
ascending entry-local lifecycle ID, which is the order their calls were first
observed. A nested call can settle before its enclosing call, but it still
follows it in the record. The REPL owns the member. It adds no durable step, no file and
nothing a replay depends on. It is written into the root result before that
result is appended, and it exists only when that append is acknowledged. An
ordinary authored error still settles with a document result and carries the
record. A root that fails at the protocol level, or one that was cancelled,
records nothing.

An occurrence names its entry-local lifecycle ID, the source it was authored in,
the offset of its opening delimiter in that source, and `ok` or `err`. Its
outcome is the one its call completed with after dispatch and cleanup. A
cleanup that fails makes the occurrence `err`. Only instructions authored in
the entry's own admitted source are recorded, including nested ones. An
imported definition or generated text is never recorded, even where its offset
coincides with an authored one. An instruction that never settled, or was
cancelled, has no occurrence. When one authored instruction settles more than
once, its delimiters take an outcome colour only if every occurrence agrees.

A settled reading colours an authored instruction's angle brackets from this
record: green when it returned and red when it failed. An instruction the
record does not name, and every instruction of an entry without a record, keeps
the source colour. The same applies to a reopened file and to one read cold page
by page. A history written before the record existed opens normally with
source-coloured delimiters. An entry it shows as unfinished resumes without any
new effect, and its eventual result carries the record. A historical prefix
that ends before the root result sees no record. A record this version cannot
read is an unreadable history, refused as above. That covers a wrong version or
shape, an ID from another entry, IDs that do not strictly ascend, a source
other than the admitted one, an offset outside it or not at a `<` in it, and an
unknown outcome. An offset that starts no authored instruction colours
nothing. Two entries with identical
source but different outcomes produce different readings.

### Reading what an entry started with and what it handed on

Select an entry, open the Bindings tab, and the pane shows that entry's
**Input**: the ordinary root values it was started with. Choose **Output** above
the rows to see the complete root data its successful result carried — every
name, including the ones it inherited and never touched, not only the ones it
changed. The heading names the Round and the view, so `Round 1 output` and
`Round 2 input` are never mistaken for one another, and each row opens its whole
value in a drawer of its own.

```text
Input   Output
Round 2 input
count = 1
config = {"mode":"draft"}
kept = "same"
```

When the live reading shows the newest Round without an explicit selection,
opening Bindings selects that Round for inspection. A saved selection keeps its scope.

When there are more values than the pane has rows, the choices and the heading
stay where they are and the values scroll beneath them, like any other list
here: the arrow keys bring the next value into view, the wheel moves them, and a
value that is not shown is not a pointer target.

An entry that changes a value it received changes its own copy. Selecting the
earlier entry again shows its Input and Output exactly as they were, and the
later entry's Input still shows what it was given.

Output says what the entry did rather than inventing a result:

- **Running** while the entry has not closed — and at any history position
  before its close, even when the file now holds its result;
- **Failed:** with the failure's message, and no rows, for an entry that failed;
- **Stopped**, and no rows, for an entry Entry Stop ended;
- **Output unavailable for this older entry** for a successful result written
  before results carried root data;
- `(no bindings)` for an Input or Output that is really empty.

Output is not always what the next entry receives. A failed or stopped entry
shows no Output, yet the values it had retained still reach its successor as
described above, and a name bound only to an entry-local value is absent from
Output while its earlier value still crosses.

The view you choose stays as you select other entries and history positions,
and an entry finishing never changes it or moves focus. It is not part of the
location. A nested component scope keeps showing the values it published. Both
views read the records the file already holds: nothing re-runs, and no snapshot
is written.

## One cold journey

The command prints what reopens where it ended: a line saying so, and under it
the whole shell command with the retained location. Run that — on this machine, in a new process,
with nothing carried over — and the same view comes back: the same Rounds in the same order with the
same outcomes, the same selected entry and scope, the same binding values, the
same transcript, the same generated source, the same recorded question and
answer, the same History positions and the same terminal output.

Opening validates every entry before returning a view, including entries after
the selected history position. The open session keeps settled entry summaries
and the bindings in effect at the head. When a view needs settled binding
values or a position inside a settled entry, it reads the corresponding
journal ranges and verifies their exact bytes against the ranges validated at
open. It reads no live component source, compiles no `eval` and asks nobody a
question. Only the unfinished final entry's retained records return to the
engine for continuation. That entry may perform work it had not yet recorded. Passive Source
and Journal inspection does not open execution. It preserves uncertainty when
no live host observation remains and never reconstructs an old joined verdict. A location naming a history
this version cannot read, or naming an entry its selected prefix never admitted,
refuses whole, with nothing appended and no execution started. The entry and
Sidekick histories are read record by record, with no limit on their combined
decoded length or on the decoded length of either file. An entry record longer
than 536,870,888 UTF-16 code units including its newline refuses with the
record number and the limit.

An interactive cold reopen shows an `XMD REPL` top bar and a centered
56-cell block headed `Opening session`. Session, Rounds and Sidekick each
have a fixed row. Session covers location resolution and opening the
store. The total time at the right includes the handoff to the live REPL.
The active step has a cyan `●`, a completed step has a green `✓`, and a
step that has not started has a grey `·` and no time. Times align at the
right edge and follow the [elapsed time rules](#elapsed-time). Retry starts
a new attempt with fresh timing.

A failed attempt freezes the timers, changes the heading to
`Session could not be opened` and marks the failed step with a red `×`.
The reason follows the steps. When the failed round is known, its number
appears above the reason. `Retry` and `Show details` sit at the left and
`Quit` at the right. Long reasons wrap and end with an ellipsis if needed
to keep the buttons visible. Show details presents the execution ID,
the reopen command and the full diagnostic. Escape returns from details.

Once a frame presents the head,
the owner asks the session to resume its final entry: on the first frame of a
location at the head, and otherwise on the first frame after a return to the
head. A location frozen at an earlier position presents its reading and starts
nothing, however it is resized or refused, and leaving it starts nothing. Only
an unfinished final entry starts, once per session. A replay divergence
then displays the refusal. Entry Stop is available while live work continues.

The entry journal is counted through EOF using the same entry boundaries and record
decoder as the paged reader. The total covers the whole journal, including
entries after the requested history position, and applies to the journal
version and exact bytes being projected. When counting cannot establish a
total, the display shows only the projected count. The bar reserves its
row under Rounds in every phase. It stays empty while Rounds says
`counting` or the total is unknown. A publication refusal before entry open shows the
failed stage without a round count.

The bar advances when an entry range projects successfully. An entry with a
recorded failure or cancellation counts, as does the unfinished final entry
once its retained prefix projects. Viewing a saved range again or continuing
an unfinished entry adds no round. A refusal preserves the number of
successfully projected rounds and shows that restore stopped. A changed
journal invalidates its total. The bar is cyan while rounds are being
restored, red if round restoration fails, and grey once it finishes.

When the rounds are done and saved Sidekick history is still being projected,
Rounds shows the completed count and Sidekick says `reading messages`.
If no conversation was saved, Sidekick says `nothing saved` during the
handoff. The requested route and
its normal focus appear with the first live presentation. A complete restore
presents the conversation and Round directly: the live conversation and
composer show no round count or elapsed time, so the first scroll moves the
conversation by the same step as any later scroll. Counting and projection leave opportunities to
present updated progress and handle terminal input and resize. An empty or
short reopen has no minimum display time. Attachment and headless startup
keep their own paths.

You may supply the include options again when reopening a location. Completed
entries show their retained output and submitted entry source even after included
files change or disappear; inspecting them reads no live component source,
compiles no eval and asks no Agent. Imported component bytes remain retained for
replay. New entries use this command's selected directories.

A component called twice keeps two source readings. Each nested source and
recorded answer belongs to the call that produced it, while caller content
projected through `<Content />` keeps its caller's source. Current records name
the owning source import directly. Older records remain readable when their
ownership is unambiguous; an older ambiguous history still refuses without
repairing its bytes or repeating completed work.

## The packaged Plan, in the REPL's own drawer

`<Plan>` is the same packaged Component `xmd plan` runs, declared by this command
rather than reimplemented by it. Its authorship turns go to the configured
provider, and its review is asked through the REPL's own Elicitation provider —
so the plan you are reviewing appears in the drawer in front of you rather than
in a readline this process is not reading.

The review is a bounded form: approve, request changes, or stop. Choosing
"request changes" without the feedback that option requires is refused like any
other invalid answer — the review stays open, no answer is recorded and no turn
begins. Supplying it resumes the same provider conversation, and what comes back
is reviewed again. Approving admits exactly the source the provider returned: the
returned program is rendered at the `<Plan>` invocation and executed inline by the
enclosing `<Evaluate>`, never appended as unrelated output.

A returned program is a generated fragment, so it runs under the ordinary ceiling
and the generated-expression grammar: it may ask questions, write files and
compose values it holds, and it may not compute one
(`specs/executable-mdx-spec.md` §5.3.3). Canonical `<Elicit>` is in that ceiling's
write table, so a generated program can preview what it is about to do and ask
before doing it — and its validated answer drives what follows through ordinary
bindings.

The ordinary ceiling is the command's default rather than the entry's answer. The
session offers it in each entry's own execution scope as ordinary middleware that
delegates first and supplies the default only where nothing nearer stated one, so
a plugin or host installation that states its own selection is the one that entry
runs under — including a defined empty one, which refuses the entry's setup
instead of being replaced.

## Sessions: two owners, and which conversation you are reading

The staged workspace offers **Sessions** and **Transcript** as peer tabs in
the left pane and in its full-width narrow outlet. Sessions answers who
participated. Transcript shows the messages those participants exchanged.

Both tabs group their rows by the originating Round in admission order. A
retained turn belongs to the entry whose journal range holds its Prompt. A
live turn belongs to the entry that started it. Selecting another Round in
the reader leaves these associations intact. Each group's divider is its Round's
number alone, as in `498`. A failed, interrupted, running or waiting Round adds its
status after a middle dot: `498 · × failed`, `498 · ■ interrupted`,
`498 · ● running` or, in amber, `498 · ? Waiting`. A divider opens that Round's recorded Output in the
shared Source/Output reader by click or Enter.

Sessions lists each exact participating session once within a Round, in order
of first participation. The same session can appear in several Rounds. Two
sessions with equal authored names have separate rows, even when both use the
same agent. Rows show the agent and authored name, or **Unnamed session** when
the name is unavailable, without raw opaque keys or `from` suffixes. The raw
provider key and originating Round are available during inspection.
Neighboring sessions occupy consecutive rows. One blank row separates groups.

Selecting a session opens Transcript filtered by its exact key, with a visible
filter label and **Clear**. All participating Round dividers retain their
original order and actions, including Rounds with zero matching messages.
Clear restores the unfiltered journal order at the unfiltered Transcript's
saved position: where the reader left it after scrolling away from the latest
Round, and the latest Round otherwise. The first frame Clear draws is already
at that position.

Filtered or not, each message takes one terminal row. It shows the message's
first line of text, after any leading blank lines and whitespace, fitted to the
terminal cells of the pane's current width, never splitting a character, and
ending in `…` where it was cut. A prompt this process is watching keeps its
state whole at the end of its row. Later lines appear only in the recorded
event. The first message sits directly below its divider.
Independent messages have exactly one blank terminal row between them. A
message's status and diagnostics remain adjacent to it.

Below a message, the Transcript lists the commands its agent ran, one row each in
the order they were first reported, marked `↳`:

```text
  500 · ● running
  [A] Check the parcel totals
  ↳ git status --short
  ↳ rm -rf build  × Denied
  ↳ git push  Allowed by you
```

While a Round runs the list holds every tool call its agents have made: the
command where one was reported and the tool's own title otherwise. Once the Round
settles, only the calls whose permission was decided in this process stay. A call
still waiting for its answer is the message's amber `asks:` row
instead, which starts at the same column as the message's own text. A plain row was allowed by the Sidekick, or asked nobody. A request
that was refused or dismissed adds `× Denied`, and one a person allowed adds
`Allowed by you`. The command shortens before either. Where every `git -C` in the
Round names the same directory, and more than one does, the rows leave the
directory out. The Sidekick conversation keeps the whole command and says who
decided.

Transcript uses the recorded origin and role. A component-generated Prompt
carries the agent mark. Actual failure and interruption stay with the message.
Routine `stopped: end_turn` notices, repeated session headings and provider
metadata stay out of the ordinary feed. The private Sidekick conversation
remains in its own pane and journal. It has no implicit Round or ordering among
entry events. Explicitly recorded Round feedback retains its existing
association and receipt navigation.

Session names and message text use normal foreground. Agent names and Round
dividers use muted grey. Active tabs, focus and applicable active states use
cyan. Origin marks and exceptional outcomes retain their semantic colors.
A clickable row has a neutral resting appearance and visible keyboard focus.

Each tab retains its selection, keyboard position and scroll independently.
A message opens its complete recorded event, with its original formatting and
every later line, in the center at wide sizes and inside its owning Round at
narrow sizes. **Back** or Escape restores the originating tab,
filter, focused item and physical terminal row. Enter reopens the same event.
At the bottom, Transcript follows new messages. While reading earlier text,
repeated arrivals leave that text pinned at the same cell and expose a single
**jump to latest**. Activating it reveals the newest message, hides the cue and
resumes following. A REPL that starts or reopens a location opens Transcript
at its latest Round, following new messages.

Outside the staged workspace the Sessions surface presents its two owners in
separate sections, Entry agents followed by Sidekick. Each section keeps its
own history order and identifies an empty or unreadable history. An execution
without a Sidekick installation has only the entry list.

**Entry agents** shows every Agent turn the entries did, in one order: the turns
the history retains, then the turns this process is watching, by the order they
were scheduled. A turn says how far it has got — queued, streaming, how it
ended, and whether the history holds it yet — and a turn that has finished is
not the same as one that has been recorded: only the second is a position you
can go to.

**Sidekick** shows every turn this execution's chat history holds, across every
conversation in it, in that history's own order — so the conversations that
preceded an agent change are still there. Each row says it is the Sidekick's,
which chat it belongs to and which agent answered in that chat, read from the
chat and the turn rather than from whichever agent is selected now. Its title is
the exact saved message a person sent; a turn that carried a previous response's
results is **Automatic feedback** rather than something anybody said, and its
machine input, bootstrap and reference chapters never become a person's words. A
turn whose request this history cannot establish says so instead of borrowing
the most recent message.

Progress and recording are separate. Before publication a row says only what
the owner has actually observed — a request asked, a turn generating, a reply
being evaluated — and never that a provider reported a start nobody reported. A
saved Prompt establishes its own completed, failed or cancelled status and
nothing about the program it returned: a completed turn with no
evaluated-response record reads **Turn saved; no evaluated reply recorded.**

A turn keeps its identity when its record arrives. The row a person is reading is
the same row before and after publication, and what replaces it is its own
record rather than a second row beside it. Entry rows and Sidekick rows are
never merged, whatever they have in common: they have different owners, so an
equal provider conversation or an equal turn number leaves two rows.

**Show token usage** is the bottom row of the Sessions and Transcript pane. The
control keeps that row whether usage is shown or not, and while a Sessions
filter is active. At narrow sizes it is part of the Sessions outlet, reached by
the surface bar or the Sessions and Transcript shortcuts. The pane does not name
the active session; [the XMD REPL details](#the-upper-left-corner) hold its ID.

Show token usage starts unchecked. Click it, or focus it with Down from the last
row of the list above it, and press Space or Enter. Up returns to that row. The
setting follows the current REPL through navigation and resizing. Every new
invocation starts unchecked, including when it opens a saved location. The
checkbox changes the presentation without starting provider work or writing
history.

When checked, each saved turn in the Transcript shows its reported token usage
beneath it, and saved Sidekick turns show it beneath their recording and outcome
in the saved turn readings. A turn's own details show it too, and there it ends
in **final report unavailable** where the turn ended without its final report,
which is why its counts are missing or incomplete. The Transcript leaves that
reason out. A turn that reported nothing at all reads **Usage unavailable** in
both. A row for a result sent to the Sidekick is in the Transcript whether usage
is shown or not; only the usage beneath it follows the checkbox. A failed or cancelled Prompt, a
failed evaluated reply and a saved Prompt without an evaluated reply each
retain their own usage. An unavailable report, an unrecorded turn and a
reported zero remain distinguishable. Reading a saved chat exposes its token
sources, counters, scopes and retained limitations as text.

Reported input and output read `↓ 123 ↑ 245`: down is input and up is output. The
two share one line where the pane has room for them. A narrower pane breaks
between them, never between an arrow and its count. A mark says how sure each
count is:

| Shown | Meaning |
| --- | --- |
| `↓ 123` | the exact count; `↓ 0` is a reported zero |
| `↓ 123+` | at least this many: the report covers part of the turn, or a turn in the total is missing it |
| `↓ 123?` | reported, and how much of the turn it covers is unknown |
| `↓ ?` | this counter was not reported |
| `Usage unavailable` | the turn has no reported counts |

The [ACP Prompt usage contract](acp-client-spec.md#prompt-usage) defines the
source views and counter meanings. For each saved Prompt, the display takes
the last token reading of each source. It counts at most one response or
quota-total view, preferring the response, when the reading covers a main-loop
turn total or a last-request snapshot and supplies a number. The turn can show
other reported views with unknown coverage. Missing counters stay unknown.
Cached and reasoning counters stay in the source detail. A reported total is
shown in place of the input and output breakdown when both are missing.

The session total, `Total · ↓ 942 ↑ 660`, sits immediately above Show token usage
in both tabs while usage is shown, with a blank row above it. It uses every saved
Sidekick turn in the retained owner history and every retained entry Prompt in
the selected prefix, once each, whichever conversation is selected. It sums each
counter independently, marks incomplete and unknown sums as above and counts
unavailable and uncountable turns separately. The associated entry outcome shows an Entry
agents summary of that entry's retained Prompts when its terminal is present in
the selected prefix. The same counter rules apply to that summary, which also
says in words what its counts cover and what limits them. Reopening,
replay and presentation read retained facts without starting provider work or
writing usage.

A conversation is identified by the provider's exact session key, offered in
Entry agents order and then Sidekick order on the non-staged Sessions surface
(each owner earliest-observed first) and by originating Round in the staged
**Sessions** tab. A queued turn whose provider has yet to name a conversation
appears in the unfiltered reading. The optional authored `<Session name>`
reported when a Prompt starts is saved alongside the key for display rather than
as a session key, so two sessions with the same authored name remain distinct by
provider key; older Prompt records remain readable without this name. A Sidekick
turn's key is the one its own saved record names — a failed or cancelled record
included — and an earlier turn's key is never substituted for a later one's.
The conversation a successful publication names belongs to its own live turn
before anything is acknowledged, and it still does not make that turn saved.

On the separate two-owner Sessions surface, a conversation filter applies to
both sections. Each owner supplies its own keys in earliest-observed order.
Sidekick facts remain available beside a historical entry prefix because they
have their own journal. Changes in other conversations preserve the reader's
route and focus.

A conversation filter key must have applicable evidence from its own owner.
A key this live owner genuinely observed remains known for that owner's
lifetime, including after Stop; saved files do not establish those ephemeral
observations. A key with no applicable evidence refuses, and cold reopening
refuses a selector supported only by an observation the former owner lost.

## Reading a previous chat

A retained eager resume refusal appears as one incomplete attempt. An
explicit message already has a durable request, including a message carrying
recovered feedback, so that request owns the attempt. Automatic feedback
records its request at canonical begin. A refusal before that boundary has
no established request and appears beside the preceding attempt on its own.
It creates no feedback intent or acknowledgement. A second ordinary outcome
for the same request still refuses the history.

An explicit message whose held same-session ensure fails before sending a prompt
remains eligible for Retry regardless of provider error code or message when its
exact input can be reconstructed. A request that carried recovered feedback
does not offer Retry for this pre-send failure when its original composed payload
cannot be restored. A failure after canonical begin keeps the established Retry
behavior. Each
failed attempt sends nothing, retains its own request and turn, and creates no
replacement. Retry selects one saved request and sends its exact text on the
same identity only when the person chooses it. Consecutive failures keep their
separate Retry controls; a later success belongs to the request selected. A
native identity mismatch, unknown prompt delivery, or unowned request offers
no Retry. Failed continuation of a saved recovery instruction retains that
instruction and the Start new chat action. Queue release and recovery ownership
remain explicit.

A failed turn whose saved diagnostic retained the agent's screened reason
displays it as literal text: alone in place of the generic `Internal error`, or
followed by any other saved message, as
[Saved Prompt failure details](acp-client-spec.md#saved-prompt-failure-details)
describes. Without a reason, a classified resume refusal displays the screened
ACP details as literal text followed by the saved recovery message. A missing or
blank detail leaves the recovery message alone. The message describes the refusal. The Retry
control belongs to the individual request that is eligible for it. The live exchange, including an original
continuation refusal, uses the same text as the saved attempt. The entry
Journal returns the canonical saved fields with their original values.

Older Sidekick chats are currently reachable only through a cold
`?sidekick=<conversation>` launch; there is no mid-session path to open an older
chat or activate a Sidekick turn while current work is live (tracked in
[#1758](https://github.com/taras/executable.md/issues/1758)). When a mid-session
turn-activation path is present, activating a Sidekick turn opens the chat that
contains it and brings that turn into view. It sets `view=sidekick`,
`right=sidekick` and that chat's own
identifier, and preserves the conversation filter, the saved surface, the
selected entry and its scopes, the history position and both texts. Bringing the
turn into view is ordinary process-local window navigation: a copied location
promises the same chat and no scroll offset. Selecting a reading starts no
provider, performs no generated program, creates no history record and stops
nothing that is running.

The turn to show is kept until a frame that measures the destination chat can
place it. The frame answering the selection is the one being left, and a frame
with no room for a chat beside the reading — or one showing Bindings — has
measured no chat window at all, so there is no offset it could compute. The
chat's own measurement is what puts the turn on screen, and what it lands on is
that turn's own evaluated reply or inert anchor rather than the first message
carrying its number.

What it lands on is also always a row that chat actually draws. Where the turn's
own reply said nothing to the person there is no such row, and the reveal is the
request that turn answered — its own, or, for a turn carrying a previous
response's results, the person request its chain began with, established from
the history's own request boundaries. Nothing is composed to be landed on, and a
turn whose containing request this history cannot establish reveals nothing
rather than a row chosen by resemblance. The next time somebody moves that
window themselves, the kept request is spent.

A turn that has no rendered reply still has somewhere to land — automatic
feedback, a saved turn with no evaluated reply, a turn that failed. What it says
there is what its records hold, and never a reply rebuilt from its source or an
extra message attributed to a person.

A chat whose own setup did not finish says so. One left prepared was
interrupted while it was being set up; one that failed kept the agent's own
reason and preserved the association before it. Either is a real saved chat a
location may name and a reader may open, and what it holds is that status — not
an absence of messages.

Omitting the chat follows the current one. An explicit identifier pins the
reading to that chat, and it has the usual controls only while it *is* the
active association. Every other saved chat is read-only: no composer, no
Send, no Retry, no Configure, no pending question, no Loop, TODO or
QUEUE and no Stop addressing it, absent from the screen, its focus order and its target map
rather than drawn and refused. When a mid-session path to an older chat exists
([#1758](https://github.com/taras/executable.md/issues/1758)), a current-chat
question's form or Configure drawer is hidden while an older chat is read and keeps
every value already typed into it.
Root actions still check the actual current conversation, so the selector can
never redirect an operation into old work.

**Back to current chat** is a filled button outside the scrolling transcript (currently
reachable only after a cold `?sidekick=` launch; mid-session return to live
unsent composer text or in-flight work awaits
[#1758](https://github.com/taras/executable.md/issues/1758)). It clears only
the chat selector: the Sidekick stays the selected reading, and the current
message comes back exactly as it was. Selecting Rounds, Sessions or Bindings
keeps the selection available for returning. Background work and resizing never
retarget a chat somebody explicitly selected and never take focus. An agent
change asked for from the chat being read returns to the new current chat by
clearing the selector; one that fails preserves both the reading and the
association it was asked of.

The list is windowed rather than clipped: it moves through as many rows as the
frame can place. Wheel input and the reading keys move its content while the
way to the other surface stays fixed. What the window is not showing is not
drawn, not focusable and reaches no pointer.

## Permission: a live request, and a retained audit

A headless child's ACP permission callback offers the original owner's actual
options. ACP and UI submit to that same owner. An unoffered option or malformed
response leaves it pending; a stale presentation cannot settle a later request.
Input withdrawal removes and joins the corresponding callback, without creating
a denial. Correlated response outcomes are transient live-turn notices outside
reply text and retained Prompt records; accepted means original-owner acceptance,
not journal publication or completed work.

A turn waiting for permission says so on its own row. A live request that needs
a person's decision opens the Sessions drawer by itself when no other modal holds
focus at the live head. The drawer shows the provider's title and tool-input description when supplied,
the literal command when present, the tool kind and the waiting turn. A command
without explanatory text is introduced by “Run this command?” Other requests
without an explanation ask “Allow this tool request?” The provider's named
choices appear in provider order, followed by **Let Sidekick decide** when available.
The drawer renders them as one group of filled buttons with plain labels. They
flow from left to right and wrap when the next button exceeds the available
width. Resizing keeps the focused button visible. A provider button selects its exact option ID. Opening it answers nothing: however it opened, focus starts on
**Your decision** rather than on a choice, so a key already in flight
decides nothing and a person moves to a choice before Enter can select it.

The drawer has the layout of an [answer form](#one-live-journey): a white
**Permission requested** heading, a filled **Close** at the right end of that row,
and the ordinary divider below. Under it come the question, the command, the tool
kind, the waiting turn, **Your decision**, and the choices. One blank row
separates each part and each
wrapped row of buttons from the next. The tool kind has no blank row between it
and the waiting turn. Everything starts at the same left edge, and the command has
a grey line at its left on every row it takes. At 72×20 the drawer fills the space
between the top bar and the timeline.

Escape and **Close** hide the drawer and leave the request unanswered. The request keeps waiting, the draft or modal it
interrupted comes back, and **Answer** or **Answer permission** opens it again. A
request opens by itself at most once, so one that was closed stays closed until a
person asks for it. A different request can still open by itself. While another modal holds
focus, or while a person is typing unfinished text in the Draft or the
Sidekick's message, that input keeps focus. The request is then offered as
**Answer** in [the timeline](#choosing-a-round-from-the-timeline). When a
permission request waits with a drawer or Configure open, **Answer** stays in
its timeline position and is available by pointer and Tab. It opens the
permission request over the current view, even if a Round question arrived first.
A waiting question alone adds no **Answer** while another drawer is open. While a Round question is open, **Answer** appears only when a permission
request also waits and opens that request. A question that closes over a draft gives
the draft its focus back, so a waiting request does not open over it. If a request arrives while the
person is typing in either editor and its Round offers delegation, the chat
buttons and **Answer** remain available after typing ends. The drawer
opens when the person asks to answer. A request without delegation can open
automatically once the screen is free. Activating either opens the live request without answering it;
settling or withdrawing that request returns to the interrupted modal — a route
drawer, Configure, a Round's question or an inspection — with
its input and the control that held focus. A request opened from **Answer** while a
new Round is being written returns to that draft the same way, at 72×20 included. A request that arrived under a modal opens by itself once the
screen is free again. A frozen position presents no live request.

The drawer shows remaining time only for an effective deadline the host knows,
never an estimated one. An ACP Prompt's timeout is counted inside its provider
runtime from a moment the host does not observe, so no current provider gives
the REPL a known deadline and the drawer shows no countdown; an unbounded
Prompt shows none either. Presenting a request never changes its deadline. A
request that expires or is withdrawn retires its drawer, its `Permission
requested` action, its **Answer** and its Sidekick actions, including while its turn is still
cleaning up. A late activation, choice or delegated reply addressed to it
settles nothing, including any later request.

While the Sidekick reply that submitted the Round is still waiting in its
Submit, the drawer and the submitting exchange offer **Let Sidekick decide**
for that one request. The control is bound to the exact live request, the Round
entry whose turn asked, and that Sidekick reply. The REPL starts this decision once
when the request arrives, even while another request is open and whichever
[loop](#sidekicks-loop) is in use. A request from a person-submitted Round waits for
the person. Redraws do not start a consultation for a pending request. The request is
sent as a decision prompt to
the native Sidekick session that submitted the Round, under that session's
current model, effort, and restricted provider. The submitting reply's XMD
evaluation stays open while Submit waits. Only these decision prompts can
enter during that evaluation. They run one at a time in arrival order. A
queued attempt withdrawn before it starts sends no prompt.

The prompt gives the originating message, Round, asking turn, command, title,
tool-input description, and offered options as untrusted JSON data. Each
option supplies its `optionId`, name, and kind. The prompt asks for one JSON
object naming an offered `optionId`. Decision prompts use the conversation's
retained turn sequence. Their replies supply permission choices only and are
never evaluated as XMD or presented as separate chat exchanges.

One attempt runs per request; a second activation while it runs does nothing,
and the drawer and chat say Sidekick is deciding. A reply that is not one such
object, names an option not offered, or arrives after the request changed
settles nothing; the reason is shown and the person may answer directly or
use **Let Sidekick decide** again. Immediately before delivery the reply is checked against the same live
request and attempt. The first accepted choice, direct or delegated, settles the
request and records who made it in the same step. For a person-submitted Round,
the transcript shows that decision under its Round heading. An answered, withdrawn or
expired request invalidates its attempt before anything else runs; the
attempt's cancellation is then joined by a task the screen owns, off its frame
loop, so a provider slow to acknowledge it holds nothing the person is using.
Sidekick Stop invalidates and cancels it the same way, and command teardown
joins it. A consultation failure leaves the request waiting for a direct answer
or another attempt. A lost Sidekick session does not start a replacement for
the decision. Sidekick Stop leaves the admitted Round and its request directly
answerable.

When the tool call carries a string `rawInput.command`, the drawer shows that
command whole, wrapped to the drawer, even where the provider's title is
generic. Beside other panes the drawer covers only the
Transcript and selected work, whichever tab is open on the right, so the chat
that submitted the Round stays readable beside it. A choice that
lasts says it lasts *for this Agent session*, because nothing here can make a
rule that outlives the conversation asking. The drawer is windowed like the list
behind it, so however many options a provider offers, each one can be reached and
**Close** never scrolls away. A drawer taller than its space opens with **Your
decision** and the first row of choices in view, and brings each button into view as
focus reaches it.

Choosing a provider option answers the request. When no provider option denies
it, **Deny** follows the provider's options and precedes **Let Sidekick decide**
when that control is available. **Deny** uses the session's denial rule and
records the person's decision. The session keeps running. After an answer,
the drawer closes when the request settles and focus returns to the waiting
turn. Escape and **Close** hide the drawer immediately and return focus to
**Answer** when there was no interrupted draft or modal.

A retained audit is inert. What the history holds is what was granted, read and
never answered again — a recorded request offers no control, and a cold process
shows the audit without offering to decide anything. Ending the command answers
nothing: a torn-down process does not fabricate a denial, a selection or a
cancelled audit on the person's behalf.

Permission composition runs outermost first: core's audit observer, this
session's authoritative policy, document/provider composition, then base denial.
One private grant ledger belongs to each inherited Prompt scope.

## Move between regions and edit within them

From the Round editor, Tab focuses Discard, then Submit when enabled. Left from
Discard focuses Format when enabled. Continue
with Tab to reach the tabs, right reading, Message, timeline, **Answer** while a
Round waits for one, Transcript, Round reading and the editor again. When the
editor is closed, the Draft region enters **+ New Round** where the Round pane is
drawn. Shift+Tab reverses the same cycle. Both directions use each
region's fixed entry; an absent region is skipped. Moving focus selects, sends
and answers nothing.

```text
Transcript -> Round reading -> Draft -> Round actions -> Tabs/Configure
  ^                                                 |
  |                                                 v
Answer <- Timeline <- Message <- TODO <- Right reading
```

Ctrl+G places one number on the divider above each available area. The numbers
leave the content visible and leave focus, both drafts and the selection in
place. A wide frame shows the shortcut legend in the top bar. Escape or Ctrl+G
dismisses the numbers. An offered digit moves focus to that area and dismisses
the numbers. An unavailable digit leaves them visible.

| Digit | Area | Starting control |
| --- | --- | --- |
| 1 | Message | Sidekick message box |
| 2 | Round actions | **+ New Round**, or an action in the open editor |
| 3 | Timeline | The Round being read, or the newest visible Round |
| 4 | Sessions and Transcript | The conversation tabs |
| 5 | Round | The Round heading, the open editor, or the open document |
| 6 | Sidekick, Todo and Bindings | The selected tab |

At 72×20, the numbers for areas 4, 5 and 6 sit under the top-bar view tabs.
When Sidekick is hidden, 1 sits beside 6 and reveals Sidekick with focus in the
message box. Area 2 is available in the Round outlet. When Sessions is folded,
4 sits beneath its controls in the top bar. The timeline has its own number
once a Round has been admitted. A modal suppresses the shortcuts and retains its
own focus.
Digit 6 continues to enter the right reading, and activating Sidekick focuses
Message.

Arrows move between local controls along their group's axis. Right enters a
vertical group from its anchor; Left returns to that anchor. A group always
enters its first admitted child. Local edges stop, and Alt+Up/Down walks the
region's controls in their described order without wrapping. No region remembers
its last focused child.

Navigation topology is derived from the active focus root's mounted controls
in canonical order whenever navigation is requested. A focusable description
may declare a region key, Tab rank, axis and recovery preference, nested groups,
innermost-group anchor status and entry preference. Covered or unmounted
controls are not destinations, and the mounted tree remains the one focus store.
Conflicting region declarations, conflicting group axes and multiple anchors
for one group refuse validation.

Tab and Backtab belong to the tree and enter the next or previous region at its
fixed entry. Other navigation keys first reach the focused control's ancestry;
unhandled keys navigate along the declared axis, into a group from its anchor,
back to that anchor, or through an anchorless group to its parent. Alt+Up/Down
uses the region's depth-first order. A pushed modal enters its first region's
entry. Survivor recovery for a removed or uncovered control tries its own
neighbours, ancestor anchors, its region's entry, then the lowest recovery
preference; it never substitutes the first control on the screen. The profile's
fixed entries and narrow recovery above remain applicable.

Draft, Message, entry-answer values, Sidekick-answer values and Configure Agent
show a caret. Left/Right and Backspace use grapheme boundaries; insertion and
paste occur at the caret. Up/Down follows displayed rows and retains the preferred
visual column; Home/End reaches that row's boundaries. Plain arrows stay in the
field. Alt+Up/Down reaches its local actions, and Tab leaves its region. Each
value keeps its own caret through focus departure, modal coverage and resize;
an explicitly replaced value or a new question starts at its end. Enter in the
Round editor inserts a newline. Enter on Submit admits the draft; other fields keep their
submission or Apply meaning. Control-J, a shifted Enter and
Terminal.app's Shift+Return insert a newline; releasing a key inserts nothing.
Control-C in a focused Message that holds text clears it, as described under
Message below.

The Round editor retains its first visible row when the caret moves within the
window. A caret move beyond the window scrolls only far enough to reveal it.
Resizing follows the same rule unless a manually wheeled position is held.

While the screen is open it enables bracketed paste. A framed paste inserts one
text value at the caret, preserving blank lines, indentation, tabs and Unicode.
CR, LF and CRLF line separators become LF in the value; framing markers never
enter it. Paste does not activate a field's submission or other keyboard actions.
The screen disables paste mode with its terminal reset on every exit.

Round reading, Sidekick chat, empty Bindings and drawer readings have one stable
focusable anchor on their first visible row. The anchor adds no row or pointer
target. Up/Down scrolls one fitted row, PageUp/PageDown moves one page less a row,
and Home/End reaches the reading's boundaries. Enter does nothing. Reading
scroll changes no selection, History position, text or running work. New output
and background questions preserve focus and a reading positioned away from its
tail. Focus, caret and navigation metadata are process-local and enter neither
a location nor a retained record.

PageUp and PageDown that a control in drawer Content does not handle move that
drawer's window by its capacity less one displayed row, with a minimum of one
row. This works from editable values and options, including a window containing
only controls. Plain arrows and Home/End keep their editing meaning. Paging
preserves values and the fixed Content entry and adds no Tab stop. If a keyboard
page move removes the focused row, Freedom chooses its surviving destination
using the existing recovery rules.

The wheel scrolls the reading beneath your pointer without moving keyboard
focus. Except for a short waiting queue, each tick requests three displayed
rows. Up moves toward
preceding content and down toward following content. Content edges stop movement
without wrapping or moving another reading. Outside the Round editor, when the
focused control is inside that reading, the wheel stops before hiding it. Use keyboard navigation to
reveal further controls, or move focus elsewhere to scroll farther with the
wheel. The Round editor can scroll past its focused caret without moving it.
Its manually wheeled position survives repaints and resizing while the draft
text and caret are unchanged. The next caret move or text change resumes caret
following from that position. A reading anchor belongs to its viewport rather
than a particular row.

## Every drawer is a window

A drawer shows as much content as its measured window holds. Wheel input over
the window and its keyboard reading or paging keys reach the rest. Questions,
permission requests, History positions, retained binding values, recorded
answers and Configure use this same bounded reading
behavior. Only the rows admitted to the window appear, receive focus or become
control targets. The Sidekick's own question is not in a drawer: its form is
[in the chat](#the-sidekicks-question).

A wheel target covers the complete measured viewport, including text, trailing
spaces, blank rows and empty body cells. Headings, borders, gutters, composers
and fixed actions are outside that target. A fitting or empty viewport consumes
wheel input without movement. Only the top modal's interactive subtree receives
scrolling; input outside it cannot reach background content, including a visibly
uncovered pane. A Round's question that stands beside the Sidekick's is not modal and
leaves the rest of the screen its wheel. At an edge, the event stops at that viewport.

Only what is in the window is on the screen. A row above or below it is in no
cell, reaches no pointer and is no stop for Tab, so the last position in a long
History is genuinely absent until the window reaches it — and then it is an
ordinary control that selects that position. Scrolling is only scrolling: it
moves the window and changes nothing else. It selects no position, answers no
question, writes nothing to the file and does not touch the location, so moving
through a long record cannot change what you are reading.

A drawer is bounded. A rule along the top of its rectangle says where the reading
behind it stops, and its title and its rows start one cell in from each side, so a
title cannot be read as one more line of what the drawer is covering. Both belong
to the rectangle and both are measured: the window is measured at what is left
after them, so a reading one row longer than that window is reached with
wheel or keyboard scrolling rather than drawn over the rule. An answer form and a
permission request have their rule [under their heading](#one-live-journey)
instead. An answer form's heading names who asks.

The title and Close stay outside the moving content.
A question's Close is fixed at the end of its heading and its Submit on the last
row, even when its fields are below the content window. The two stay one group for the keyboard. A waiting permission
request is offered on the row above Submit.
Tab cycles Content -> Actions -> Exit; Shift+Tab reverses it. Content enters the
first admitted field of a question (its text line, its chosen value, or its first
value when none is chosen), Agent for Configure, the first offered permission
option, or a reading anchor. Actions enters Submit for a question, Apply for Configure, and Close
otherwise. In Configure, the next Tab after Apply reaches Close. Local arrows
and Alt+Up/Down reach the other controls. Opening a question reveals its first
field, and opening a permission request starts on **Your decision**. Escape closes the top drawer.

Escape and **Close** restore the pane or modal a permission request
interrupted and leave that request waiting. Closing either question form keeps ordinary draft
values and clears passwords. Configure close discards unapplied choices. Successful answers retain their own
existing destinations when visible. No background update can issue a late
restoration. The rows around the body stay where they are — **XMD REPL** stays
reachable from inside an open drawer, where it belongs to that drawer. The
timeline keeps its numbers under a modal and takes no focus or pointer.

The drawer is measured within the space between the identity header and the timeline,
in the rectangle its owner already uses. Its fixed title and actions carry its
guidance. Above Content, show what Enter does for the focused control, Esc to
close, Tab to move, and PageUp/PageDown to read more. Keep reading and editing
directions appropriate to the focused control. Fit this guidance to the measured
drawer width in as many rows as it takes. Its rows reduce the scrolling Content
window, and the fixed controls stay reachable. The live permission drawer and the entry's own question drawer omit these guidance rows. They show the request and its answer controls.

The right pane's two tabs are its heading: `Bindings` and `Sidekick` side by
side on one row, in that order, each name said once and neither repeated by a
title of the column's own. Which one is showing is its bright name and the
[line under it](#what-the-emphasis-says), and keyboard focus is a separate
mark — focus on a tab does not select it until it is activated. Each tab is as wide as its own name, so a
pointer aimed at a name reaches the tab bearing it. When the Sidekick is the one
showing, the pane holds its acknowledged chat, the one box its messages are typed
into, and the [composer controls](#message-and-the-sidekick-tray).
The tabs stay above the reading and the box below it, so the way between the two
readings and the place a person types do not scroll away with the conversation.

Every message keeps its own rows. A message is fitted to the width the pane was
measured at before anything counts rows, so its line breaks, blank lines and
whitespace survive and one that is wider than the pane is paid out over as many
rows as it needs — the message after it begins below the last of them. Nothing
is truncated and nothing earlier is dropped to make room.

The chat follows its newest messages. A message arriving, or a live preview
growing, moves the window far enough to keep the latest rows at the bottom;
earlier ones move up and stay reachable with the wheel and reading keys. Scrolling up is how you stop following, and that reading stays where you
left it while messages continue to arrive and be saved — reaching the end again
resumes following. While newer rows are below the current reading,
`Jump to latest ↓` is set into the right end of the line that ends the chat, with
two cells of the line after it. It takes no row, so the chat keeps its size when
it comes and goes. It has no fill until it has focus, and is still a control for
the pointer and the keyboard. The wheel over the line or over the control
scrolls the chat. Activating it shows the latest
rows and resumes following. A turn chosen from Sessions takes
precedence over following, and a previous chat stays where it was put while the current one
works. None of this is in the location: a copied location restores the chat
somebody selected and promises no scroll position.

Outside drawers, the [execution state](#what-the-screen-says-the-execution-is-doing)
explains what keeps the next Round from starting. The Round editor heading reads **New round draft**. Other focus destinations remain available
through the existing Tab traversal and Ctrl+G hints.

The Round editor holds this execution's next document. Its Submit runs that
document. Enter in `Message Sidekick` asks the Sidekick. Typing and Backspace reach whichever holds focus and leave the other
exactly as it was. Both texts survive switching tabs, navigating History and
resizing. The location carries the Round draft. The execution keeps the
Sidekick message in [private local state](#what-is-retained-and-what-is-not).
An empty box sends nothing.

Each of the three columns keeps one blank row above its first heading. It is
layout space rather than a row of content: it holds no text, reaches no pointer
and is no stop for Tab, and both passes measure it, so what a column has left
for its reading is the engine's own remainder after it. The lines between the
columns run through it. The narrow profile routes one outlet, heads no shared
column and takes no gap at all.

A divider across the pane lies directly under every row of tabs and every pane
title, the new Round draft's included, and an open tab's line is drawn on it. A
title that needs several rows has it under the last of them. It is a row of its
own: what is under it starts on the next one, and an open question's heading and
divider take the same two rows. It holds no text and is no target.

The Transcript's name is inset by the same two cells its body is, so the column's
heading lines up with what it names. The band around it keeps the whole inner
width: it draws the header surface and the rule that closes it, and only the row
holding the text moves.

#### Column widths

In the staged workspace the widths of the three columns depend on the terminal's
columns alone, from 120 up. Each width includes the column's margins and divider.

- **Sessions and Transcript:** `round(24 + (columns - 120) * 0.3)` up to 160
  columns, which is 24 to 36 cells. Then one more cell for every 8 columns, up to 48.
- **Sidekick:** four sevenths of what that column leaves, rounded down, at least 56
  and at most 99. At 99 a chat line holds 90 cells.
- **Round:** the rest.

| columns | Sessions and Transcript | Round | Sidekick | Round, folded | Sidekick, folded |
| --- | --- | --- | --- | --- | --- |
| 120 | 24 | 40 | 56 | 52 | 68 |
| 157 | 35 | 53 | 69 | 68 | 89 |
| 160 | 36 | 54 | 70 | 69 | 91 |
| 190 | 39 | 65 | 86 | 91 | 99 |
| 240 | 46 | 95 | 99 | 141 | 99 |
| 320 | 48 | 173 | 99 | 221 | 99 |

<a id="folding-sessions-and-transcript"></a>
#### Folding Sessions and Transcript

`‹` at the right end of the row holding the **Sessions** and **Transcript** tabs
folds their column. It is grey with no fill until it has keyboard focus.
The column takes no cell, no divider is left behind, and the
Round and Sidekick take its room by the widths above. The Round's text then starts
under the name in the top bar.

While the column is folded, one filled button after the navigation arrows
names the tab that was open. It reopens the column on that tab and returns
focus to its last row, or to the tab itself if it held none. Folding focuses
this button.

The fold and reopen controls work by click and by Tab and Enter. While the
column is open, Left and Right move along its tabs and to `‹`. Ctrl+G 4
reaches this area.

The column starts open each time the REPL starts, and the choice is in no location
and no record. Resizing neither folds nor opens it. A narrow frame shows one view at
a time, draws no `‹`, and keeps the choice for the next wider frame. Going **Back**
to a message or Round opened from the column opens it, because the focus it restores
is in there. Folding keeps each tab's place, filter and scroll, both drafts, the open
Round and any waiting request. The timeline stays whole.

At tighter widths the cells around the tabs and `‹` give way so both tab
names stay whole.

Outside the staged workspace the sidebar is thirty-six columns at both the
wide and the medium profile, and what is left is split equally between the
Transcript and the right pane, in whole cells, with the spare cell of an odd
remainder going to the Transcript. The right pane holds a conversation, which is
the reading that wants the room, and it is the same width under either of its two
tabs.

Thirty-six rather than a share of the terminal, because this column's two
readings are rows of text that have to be legible whole: `completed, not
recorded yet` is the longest state a turn carries and `All conversations
(filtered)` the widest control, and a row that cut a turn's state in half would
say something untrue. Thirty-six leaves thirty-two inside the body's gutter and
thirty past the control's leading cell, which is the room the column had before it was
inset — so the same rows fit, at the medium profile as well as the wide one.

The reading has no window buttons or extra Tab stops. Wheel input and the
reading's keyboard navigation move its content. Meaningful navigation controls
keep their pane's surface. The Round's and Sidekick's buttons have a fill of their
own, and Apply, footer actions and drawer choices keep the draft's action surface.
[What the emphasis says](#what-the-emphasis-says) defines how each of them shows
focus.

Every shared column's body sits two cells in from its pane on each side: the
Sidekick's chat viewport, composer and announcements; the
Transcript's directions and retained reading; and the sidebar's Sessions and
Rounds lists. Each column's heading — the
Transcript's band, the right pane's tab row, `Sessions` and `Rounds` — spans the
whole column, because a column says what it is across its full width, and the
edge under a band spans it too. The gutters hold no text, are part of no row and
are no part of any pointer target; they carry the surface of the column they are
in. Bindings keeps its own layout, and the question drawer keeps the whole pane.
Configure anchors to its composer button.

Text is fitted to the body that holds it rather than to the pane above it, so a
line too long for a narrowed body is paid out over more rows and the rows a
window cannot hold are reached with wheel input or the reading keys. The
narrow profile routes one outlet, has no shared column and is given no inset of
its own.

<a id="message-and-the-sidekick-tray"></a>

Message is the input box at the foot of the Sidekick pane, and nothing of the
pane is below it. From top to bottom the pane is the conversation, a line across
its full width, any waiting messages, all of the Sidekick's controls, then the
box. The line takes one row and is there at every size wherever the box is. No
blank row stands between the controls and the box. The controls
are on the pane's own unshaded surface (`#0a0c0e`). This is the pane at 120×30 while
Sidekick works and asks, with six messages waiting and the chat scrolled up:

```text
─ Answer Sidekick ───────────────── Jump to latest ↓ ──
   Queue
   [U] Weigh parcel 1.                              X
   [U] Weigh parcel 2.                              X
   ↓ 4 more

  gpt-6.2-sol medium   ↻      Enqueue   Stop Sidekick
 ┌───────────────────────────────────────────────────┐
 │ Send sidekick a message                           │
 └───────────────────────────────────────────────────┘
```

This is it at 72×20:

```text
──────────────────────────────────────────────────── Jump to latest ↓ ──
   Queue
   [U] Weigh parcel 1.                                              X
   ↓ 5 more

 gpt-6.2-sol medium   ↻   Answer Sidekick     Enqueue   Stop Sidekick
┌────────────────────────────────────────────────────────────────────┐
│ Send sidekick a message                                            │
└────────────────────────────────────────────────────────────────────┘
```

The settings button and the loop button are at the left of the row of controls. At its right
are **Enqueue** and **Stop Sidekick** while Sidekick works, and **Send** when it
is idle. Once a Stop has joined, **Start Sidekick** stands there until it is pressed. The
full labels tell **Stop Sidekick** and **Start Sidekick** from the Round's own
**Stop**.
[Waiting messages](#waiting-messages) are directly under the line, and one blank row
follows them at every size.

Without a queue, the controls sit directly below the divider at every size.
**Answer Sidekick** follows the loop button when the control row itself is at least 68 cells
wide. This includes 72×20, and starts at 161 columns with
[Sessions and Transcript](#folding-sessions-and-transcript) open or 125 folded.
On shorter rows the button sits in the left end of the divider, aligned with
the settings button. Its amber fill turns cyan on focus. `Jump to latest ↓`
keeps the right end of the divider. Showing, hiding or focusing either button
leaves the chat, queue, controls and message box in place.

The controls take one row at every size and never
wrap. When they do not all fit, the loop button gives up its word first and shows its
icon alone. Then the name on the settings button is shortened and ends in `…`. The panel it opens gives the settings in full, and every other label
stays whole. A row that can hold **Answer Sidekick** keeps the cells for it while
nothing is asked, so a question that arrives moves no control and changes no name.
Alt+Up walks from Message through the controls from right to left, then **Answer
Sidekick** when it sits in the divider, the waiting messages and `Jump to latest ↓`.
Alt+Down walks back to Message.
The loop button opens [Sidekick's loop](#sidekicks-loop). It reads `↻ Loop` in the
ordinary button colour while the packaged loop is in use, and `✎ Loop` in violet
(`#b8a8ec`) for any other. Stop, Send and Enqueue are filled rectangles (`#26343e`) with
one cell of fill on either side of the full title. Stop Sidekick's title is coral (`#c3756e`). Send and Enqueue are light
(`#e6ecf0`) with a message and remain visible, muted (`#495259`) and disabled
when the composer is empty. Focus fills a control's own cells, so nothing moves.
The box is a thin edge around the message, with no heading,
label or focus styling of its own: the edge is the focus mark, cyan while Message
holds focus and neutral grey when it does not. The message is drawn inside the
edge at the box's measured inner width. For editable-cell pointer focus, see
[pointer focus on Sidekick](./sidekick.test.md#pointer-focus-on-sidekick)
and [pointer focus on TODO](./sidekick.test.md#pointer-focus-on-todo).
An empty message shows the muted placeholder `Send sidekick a message` in the
first row, behind the cell the caret takes, so it stays in place when focus
arrives. The placeholder never enters the message value. The first character typed replaces
the placeholder, and clearing the message brings it back without sending
anything.

The [composer sizing](./sidekick.test.md#composer-sizing) journey defines the default
editable-row limits for newlines and soft wraps at 160×36. At 72×20 the box has one
row for text while it is empty and grows from there, up to the same limit. The visible window follows
caret movement. Rows outside it remain in the message. Where
space is limited, the box uses fewer editable rows, down to one, to leave a
row of chat. Growth takes rows from chat, which keeps following its newest
messages as its room shrinks.

Wrapping is display only. The submitted text preserves the line breaks, blank
lines and whitespace you typed. Long words wrap between graphemes. The block
has one focus owner, one value and one Tab stop. Submission works the same
on one row or several.

A multiline paste remains one editable Message and starts no send, waiting
message, entry or provider work. Enter or the composer action submits the
complete value once, including text inserted at a middle caret. Pasting while a
turn is running leaves that draft unsent when the turn finishes.

Control-C while Message has focus and holds any text, whitespace or several lines
included, clears it: the value is empty, its caret is at the start and Message
keeps the focus, so typing goes on there. For its effect on the saved draft, see
[saved message draft](./sidekick.test.md#saved-message-draft).
The Round draft and its takeover, a question's answer, the
queue, the Sidekick's exchange and any admitted entry stay as they were. On an
empty Message, Control-C leaves as it does everywhere else.

Sending from the composer starts one pending Sidekick message in the chat.
Its status is Sidekick's own row: a spinner, `Sidekick`, and what it is doing after
a dot, starting at `⠋ Sidekick · working`. At the right end is the time of
Sidekick's whole turn, which goes on when those words change, so
`⠹ Sidekick · waiting for Round 667` can end in `22m 12s` when the wait itself is
shorter. The status reports evaluation or a specific wait when the owner observes it.
A live preview keeps the status with that response. Completion, Stop and failure settle the
pending status. While Sidekick is working, you can compose the next message. Enter in Message
or clicking Enqueue appends the nonempty draft once to the waiting queue and
clears the composer. The active turn continues and the queue keeps admission
order. An unsent draft stays in the composer when the turn finishes. Stop
joins only the Sidekick turn, and [keeps a message nobody has yet](#the-file-in-use). An entry it already admitted belongs to the
session and goes on running. See the
[waiting messages journey](./sidekick.test.md#waiting-messages).

What the response is saying arrives as it is written. The literal `<Output>` of
the source that has come back so far is shown in the chat as a preview, with
nothing pressed to make it appear, and the same item becomes the reply when
there is one. It is only ever what the agent has literally written: computed
text waits until something computes it, an example in a fence is an example, and
a prefix that cannot be read as a root shows nothing at all rather than source.
Nothing of it has happened — no control has run, no entry has been filled, no
turn is acknowledged — and a prefix that happens to read as finished is not
permission to run it. The preview, the reply and every other conversation body
are drawn as [written Markdown](#written-markdown-in-output-and-in-the-chat).

An Output declaration can sit inside control flow or a scoped component. Its
text waits for evaluation when an executable ancestor decides whether or how it
renders: neither arm of an If previews, even with a literal true condition.
Unconditional Output directly nested inside Output previews its literal text
once. Passive examples stay literal, and unfinished enclosing syntax does not
expose its nested declarations as top-level text. A complete conditional response
can therefore be valid and have no preview text.

When a finished response leaves an `Output` element open, validation refuses the response before its controls run. Sidekick receives feedback asking it to resend the answer with an explicit `</Output>`. Earlier completed actions stand.

A finished response can also hold an answer and no `Output` at all. When it has
text and no executable element, it is [refused](#submit-receipts) for the missing
`<Output>` block. The chat shows that reason, and Sidekick receives feedback
asking it to resend the answer inside `<Output>...</Output>`, on the same
message. A tag in a fence or a code span is text here, and so is any tag but
`<Output>` left unfinished. A response that runs a control needs no `Output`,
with or without Markdown around the control, and a declared `Output` that no
executed branch reaches completes with nothing shown.

A preview stays a preview while the response runs its controls, and only the
evaluated reply replaces it: actual Output, including the partial Output an
ordinary runtime failure leaves, with the effects it performed before failing
standing.

A reply that succeeded and selected no `<Output>` said nothing to the person,
and the chat shows nothing for it — no empty row, no sentence about the absence
and no bare name. It is not a failure and not an omission: running controls is
the work, and its account of itself is the saved turn in Sessions and its own
records. Its request stays where it is. A reply that *failed* keeps its recorded
reason in the chat whether or not it selected any Output, and where it had
rendered some, that text stands after the reason; a failure is a fact about the
evaluation, so what is shown of it never depends on what the response chose to
say. The turn a provider finished and whose evaluated reply nobody recorded is
neither of those, and keeps saying exactly that.

Generation can also end without a reply. A provider failure leaves the attempt
as this history saved it: the literal Output of what it had said, beside the
reason it stopped, and none of its controls run. That attempt stays in the item
its preview was in — one account of one failure, where the saved one takes the
live one's place inside the row rather than arriving beside it. A conversation
reopened later, which has no live row to keep, shows the same attempt as the
turn it was. A Stop leaves what was on the
screen as an attempt too, but claims nothing further — no turn, no acceptance,
no reply and no recorded failure — and nothing of it is written down to preserve
a screen, so a conversation reopened later has no account of it. A new message
replaces whatever was left that way.

How far each reading is scrolled belongs to that reading, and to this process
alone. Two bindings that happen to share a name in different scopes are two
readings and keep two positions; a reading you come back to opens where you left
it, bounded by what the window now holds; and a reading you have not opened
starts at its first row. No location and no record carries any of it, so another
process opening the same URL opens each reading at its start.

## The form language a question is drawn in

A top-level string field marked writeOnly is presented as a password. Its entered text is absent from validation diagnostics and submit observations. The live resolver still supplies the original answer to Core. A correlated marked question with no capable ACP presenter is refused and withdrawn; closing or cancelling an unmarked presentation retains its existing pending behavior.

The child ACP path delivers the actual message and complete normalized schema. A
question asked with fields is offered with each field in its own type, and is
answered with typed values.
Standard requestedSchema preserves original field names and unconditional rules;
visible text explains conditional requirements. Namespaced optional metadata
retains the complete if/then schema for capable clients. Original Core validation
still decides acceptance. An invalid answer reports normalized issues and leaves
the same request pending; a fresh presentation can correct it. UI and ACP stale
responses refuse after one owner resolves. A client without form capability sees
the full question and a precise refusal, while the child keeps waiting.

A question's schema is read whole before anybody is asked. What this REPL draws
is a closed object of string fields, each with its title, description, whether it
is required, its minimum length and the exact enum values it accepts, plus at
most one `if`/`then` condition that requires further fields when one field takes a
stated value. A schema outside that language is refused by the provider, naming
the exact path that put it outside — and the refusal has asked nobody, published
no drawer and moved no counter.

Every answer is validated by the compiler that will judge it, so what the screen
enforces and what the record accepts cannot disagree. An invalid answer keeps the
question open with its issues under the fields they belong to. A field that was
deliberately cleared of its text is present and empty; one nobody touched, or
whose choice was let go, is absent.

## Context compaction notices

Sidekick and ordinary Agent chat show `Context compacted` as a fixed system
notice in the owning turn's group, before its reply. Each confirmed completion
adds one notice. The live cumulative count is replaced by the canonical saved
count when the turn settles; settlement adds no duplicate. Reopening uses that
same saved count, with absence in historical records meaning zero. Notices are
separate from assistant text, generated source, summaries, normal tool activity
and usage. A start, failure or cancellation alone adds no notice. A later turn
failure does not remove completions retained in its acknowledged Prompt record.

## Cold Agent reconstruction

A cold process over a retained location shows the Agent work the history holds:
the turns, their conversations, their text, how each ended, the questions that
were asked and the answers that were given, the program a generated fragment
admitted and what it wrote.

Work a packaged Component did on the entry's behalf is shown under that
Component. A declared component's record retains the origin it is known by and
the bytes it is, so the scope every effect inside it is recorded against is the
one the history already describes — and the program that Component returned is a
scope of its own beneath it, owning the questions the program asked, which carry
a place in the generated source and no path at all. A turn whose provider failed or was cancelled
restores with the text it had streamed and the status it ended with, as terminal
retained state — never as queued, streaming or reconnecting.

No provider is reached to do it, no adapter is materialized, and nothing is
appended: the history file is byte-identical before and after a cold run.

## How this command ends

A connected child UI ends with **Detach REPL**, terminal EOF or connection loss.
Each joins its UI readers, terminal modes, rendering, frame demand and exclusive
lease. The parent-owned root and independently admitted work continue; reattachment
shows current state without replaying acknowledged effects. In the owning parent,
`<XMD.Session.Shutdown sessionId={child.sessionId} />` stops the exact child and
returns after actual root, socket and process cleanup joins. Ending the parent
performs the same cleanup. Unknown/ended IDs refuse. Cold retained-history opening
is a separate operation and does not reopen an ended resource.

Parent registration waits until the child's root, exact selected Sidekick
conversation and private endpoint are ready. Before that transfer, creator
cancellation joins startup rather than leaving an unregistered child alive.

Activating **Exit REPL**, pressing Control-C, Escape on the too-small refusal, EOF, a
renderer that cannot present, a terminal that fails mid-read and a cancelled
command scope all end the same way: the owner cancels and joins every Prompt, provider task, pending
permission operation, observer and frame subscription it started, appends nothing
after that, and gives the terminal's modes back exactly once. Work that was
interrupted leaves no record, because a record for it would be a record of
something that did not happen. What was already appended stays readable, and is
what a cold process shows.

One chord ends it, and it is the only one: Control-C. Raw mode clears `ISIG`, so
no signal reaches this process and the byte is the whole of the notice — which is
why dropping it with the other chords left the reflex every terminal program
answers doing nothing, and saying nothing about why.

The one place Control-C means something else is a focused Message that holds
text, where it clears the message and the command goes on. Everywhere else no
mounted control handles the key, and the command answers it as leaving: ending is
a lifecycle outcome its owner decides. That includes a Message holding text behind
a drawer or on a reading that is not shown, because it does not have the focus, and
an attached child UI, where leaving detaches it as **Detach REPL** does. A burst that
clears and then leaves acts on nothing after the leaving keystroke.

Control-C also leaves a session error page or a screen below the minimum size.
Before the first frame is presented there is no focused Message, and Control-C
leaves.

A stopped cold restore offers **Retry**, **Show details**, and **Quit**
when the terminal fits the controls. Retry joins the failed passive read and
starts a fresh attempt for the same location. It resets the count and
diagnostics and checks the retained history, publication and applicable project
consent again. Plugin assembly and live admission keep their existing failure
outcomes. The details view shows the safe diagnostic in a scrollable reading.
Escape from details returns to the stopped count.

Quit or Escape from a stopped restore joins input and gives back the terminal
before reporting the same diagnostic on stderr. It exits nonzero without a
reopen command. Leaving during restoration joins the active attempt and
prevents a live frame from that attempt. The history refusal remains whole,
including when part of the journal projected before the failure.

A project review shown before the workspace keeps its own `[exit]`.
The session error page offers **Exit REPL** or **Quit** directly.

### When the session cannot be shown

A session error page replaces the entire workspace when no session reading can
be drawn. It covers an opening refusal outside the restore screen and a failure
to read the live session or the selected earlier history position. If the
workspace is readable and only an action is refused, the refusal stays beside
that workspace. An error recorded by a Round is part of its Output. A terminal
below the minimum size, a question before opening, and the restore screen keep
their own layouts. A failure that ends the process is reported to the terminal.

The top bar shows **XMD REPL**. A centered 56-cell block begins at the same row
as the opening screen. It has a bright bold heading, a blank row, and a red
`×` followed by the wrapped reason. Long reasons end in an ellipsis before they
can push the actions off screen. Buttons take their usual theme styles and can
be reached by keyboard and pointer. Focus begins on the first button.

| Where the read failed | Heading | Left actions | Right action |
| --- | --- | --- | --- |
| Before the workspace opened | Session could not be opened | Retry, Show details | Quit |
| While reading the latest point | Session history could not be read | Retry, Show details | Exit REPL |
| While reading an earlier point | This point in history could not be read | Jump to latest, Show details | Exit REPL |

While the workspace is open, a Round that is still running is named with a cyan
`●` and its elapsed time at the right edge of the block. An unsent message held
by the session is indicated by a green `✓` and **Your unsent message is kept**.
Each line appears only while its condition holds.

**Retry** rereads the same location once immediately. An open REPL continues its
ordinary rereads and restores the workspace at its selected Round, tab and
unsent message when the history becomes readable. **Jump to latest** leaves the
earlier position and reads the latest one. Neither action starts or replays a
Round. **Exit REPL** leaves through the established session exit and stops any
work that exit would stop. **Quit** leaves through the established startup
refusal, with the same error on stderr and the same status. Control-C uses the
corresponding exit. Escape quits before the workspace opens. On the open
session’s error page Escape leaves the session running.

**Show details** opens the same **Error details** reading from the session
error page and from a stopped cold restore. Its sections show the error type
and reason, the session ID, the reopen command, and the complete available
diagnostic, in that order, wherever those values are available. Details offers
a readable, scrollable selection for copying. It respects the same secret
disclosure decision as the original error. **Close** or Escape returns to the
previous error page.

Leaving takes no further keystroke. The terminal's bytes arrive on a stream the
command owns, and releasing it cancels the read it was holding rather than asking
the terminal to finish one: a release that waited for the next key would make
leaving cost the very thing the person has stopped doing.

The terminal-input resource arms release before acquisition can suspend.
Release actively cancels and joins the outstanding native read, is idempotent,
and leaves no reader, listener, task or unsettled promise behind. EOF closes
the stream normally; read failure is a terminal failure; owner cancellation
is neither an EOF nor a read failure.

The location it prints is the one it was showing, minus the drawers only a running
process could have mounted: a waiting question and a pending request are in no
history, so a location naming one is a location nobody could reopen. The
location keeps the history position, the surface, the selected entry, the
conversation filter and the Round draft.

## Copying readable text

Dragging with the primary pointer across readable text within a single pane
highlights only that pane's logical text while the pointer is held and requests
one clipboard write on release. Readable panes cover Round Source, Round Output,
receipt and inspection details, person and Sidekick chat messages, and visible
Transcript message text. Selection stays clamped to the originating pane when
the pointer crosses a pane edge, joins visual soft wraps, preserves source
indentation, spaces and hard line feeds (`\n`), and excludes chrome, origin
chips, gutters, guide lines and truncated hidden suffixes.

Pressing and releasing without movement on a linked row opens its destination
without requesting a clipboard write. Once dragging selects text, releasing
copies once and leaves the selected reading unchanged. On a truncated Transcript
row, dragging copies only the visible text; clicking opens the underlying event
details with its full text. Buttons, tabs and Round numbers keep their
existing click activation with no copy write.

Dragging inside Round Draft or Sidekick Message selects text for editing
without requesting a drag-to-copy write; typing replaces the selection and
Backspace removes it. Explicit copy uses `Ctrl+Shift+C` or `Ctrl+Insert` to
write the focused editor's selected substring to the clipboard, leaving plain
`Control-C` with its existing clear-Message or exit contract.

After the host confirms a clipboard write, one transient **Copied N characters**
receipt (singular **Copied 1 character** for one cluster) appears at the right
edge of the terminal, with Sidekick open or closed and at wide and narrow
sizes. It takes the lowest row above the footer where it covers no control
outside scrolling content, so **Send**, **Enqueue** and the Round's controls
stay readable while it shows: with the Sidekick's message box open that is the
box's bottom edge. It never moves content. The count measures the exact written payload in extended grapheme clusters, including one cluster for each
logical LF. Refused writes and request-only terminal transports such as OSC 52
show no success receipt. Receipt expiry removes only the overlay and leaves
content bounds, scroll position, focus, unsent drafts and footer controls
unchanged.

## The upper-left corner

**XMD REPL** is the first text on the screen. It and the **Sessions** tab start in
one column, from 129 terminal columns up. A narrower terminal starts the tab nearer
the edge, [to make room for `‹`](#folding-sessions-and-transcript). It is a control: click it, or reach it with Tab after the timeline, and
press Enter or Space.

It opens the session's details directly below itself, aligned to its left edge.
The details hold the whole session ID and **Exit REPL**, which an attached child
UI shows as **Detach REPL**. Focus goes to **Exit REPL**. Escape or a second click
on **XMD REPL** closes the details and returns focus to where it was. Opening and
closing them moves nothing else, changes no location, and leaves the work, the
draft and any open drawer as they were. A permission request that arrives while
they are open waits until they close.

The details open the same way over a running Round, a drawer, a question and a
permission request, and leaving from there is the same leaving: an unanswered
question stays unanswered and an unfinished entry stays unfinished.

## What the screen does at each size

| terminal | what it shows |
| --- | --- |
| `160x36` and larger | an identity row, and a blank row below it; Transcript, Round reading or its Round editor, and Sidekick, 36, 54 and 70 columns wide at this size and [wider in a larger one](#column-widths); the drawer layer; the round bar at the base of Round reading, then the timeline's divider, then the timeline on the last row |
| `120x30` and larger | the same three columns, with widths of 24, 40 and 56 at this size |
| `72x20` and larger | One full-width routed surface below the top bar, which holds the view switcher and, on its second row, their divider with the open view's line on it. The timeline is the final row, below its divider. The Rounds outlet's round bar, when present, is directly above that divider. The timeline marks the selected Round and every outcome in every outlet, and nothing repeats them above it. The newest number marks a running Round across all three outlets. |
| smaller than `72x20` | a refusal saying the minimum, that growing the window recovers, and that Escape leaves; it shows nothing else, and offers no control to point at |

The [Sessions and Transcript tabs](#sessions-two-owners-and-which-conversation-you-are-reading)
share the left pane at wide sizes and the Sessions outlet at narrow sizes.
Output previews start at the first nonblank line. Entry output and Sidekick
replies preserve indentation, internal spacing and recorded output.

An addressed Sidekick exchange keeps the person's message and the explicit
Output from its saved replies. A queued person's message keeps its own request
even when the same prompt delivers earlier feedback. When the loop sends a Round
result with a waiting message, the Round's receipt reads
`↳ Result sent to Sidekick with 1 waiting message`. The delivered message
appears once in chat with `· sent with Round n result`. The association comes
from response and request records. It appears when the combined prompt begins
and remains inspectable after delivery. Reopening restores it. Other messages
stay queued until dispatched. See the
[combined Round and message journey](./sidekick.test.md#round-result-with-a-waiting-message).

### Sidekick's steps under each Round

The Sidekick conversation lists automatic work under the Round whose result
that work answers. It uses the recorded result and response associations, so a
read of a different Round or a project file belongs to the Round that prompted
the read. The Round heading, first line, status, agent and permission rows keep
their order. The following rows come after them, in this order when present.

| Row | Admission | Opens |
| --- | --- | --- |
| `↳ Started by Sidekick` | A recorded Sidekick submission admitted the Round | The submitting turn's Source |
| `↳ Result sent to Sidekick` | The Round result reached its receiving turn | Output containing the delivered result |
| `↳ Explored · Checked Round 186’s history` | Sidekick did automatic work in response to the Round | The operation's Output and its Source |

Only the first exploration row says **Explored**. Later rows use `↳` and a
sentence. While the automatic work continues, **Exploring** uses the active
lifecycle color and the action sentence uses metadata color. A silent turn
that only drafts and starts the next Round is reached through the new Round's
**Started by Sidekick** row. A person-started Round has no such row. Result
receipts use their recorded links, including every Round when one packet
delivers more than one result. Where records establish no single Round for
subsequent work, the work keeps its conversation position.

A person message, a Sidekick reply with Output, and the next Round each start a
new group. Read results following a person message or a Sidekick reply keep
one always-open `[S] Exploring` or `[S] Explored` heading. The heading takes
no focus. A turn that ran nothing and said nothing adds no row and leaves that
group open. Results that change something, wait for a decision, or have no
recorded read outcome keep their own inspectable feedback rows. A group never
crosses conversations.

When recorded drafting or submission fails before a next Round exists, the
originating Round shows `↳ × Couldn’t start the next Round` in failure color
with the recorded reason below it. After a person message or Sidekick reply,
the same row stays there. It opens the failed turn and remains after a later
successful attempt. Other failed or stopped automatic turns keep visible rows
where they happened. The reading uses the same records when reopened.

The rows are fixed sentences filled in from the recorded commands. They say
what happened and never why, and no agent writes them.

| command | row | when it failed |
| --- | --- | --- |
| `<REPL.Search>` | `Searched files for "Count zero"`; the scope reads `files`, `history`, `files and history` or `earlier chats` | `Couldn't search files for "Count zero"` |
| `<REPL.File.Read>` | `Read notes.txt` | `Couldn't read notes.txt` |
| `<REPL.InspectImage>` | `Looked at an image` | `Couldn't look at an image` |
| `<REPL.ImportAsset>` | `Imported an image`, or `a file` where the path does not name an image | `Couldn't import an image` |
| `<REPL.Entry.Output>` | `Read Round 4's output` | `Couldn't read Round 4's output` |
| `<REPL.Entry.Journal>` | `Checked Round 4's history` | `Couldn't check Round 4's history` |
| `<REPL.Chat>` | `Looked through earlier chats` | `Couldn't look through earlier chats` |
| any other read, by its name | `Ran REPL.Bindings` | `REPL.Bindings failed` |

A response with several commands lists their sentences on one row, separated by
semicolons, when they fit on one terminal line. Otherwise the row reads
`Ran 3 commands`, with `, 1 failed` when some failed.

A query, path, scope or Round number appears in a row only when the row's own
receipt shows that same value, in its source or its recorded packet. A command
can record what an expression came to while the receipt shows the expression
alone. The row then says less: `Searched saved text`, `Read a file` or
`Read a Round's output`. Terminal control characters in a shown value are drawn
inert.

Activating an inspectable row under a Round opens **Sidekick’s work** with
`Round n` in metadata color beside the heading. The default is Output, except
**Started by Sidekick**, which opens Source. Both tabs and the underlying
receipt and turn destinations remain reachable. At 72×20 the inspection opens
in the Rounds outlet and the Sidekick tab returns to the conversation. Escape
closes the inspection and restores the originating row and its reading position.

Clicking a feedback row or pressing Enter on it opens Output.
The receipt URL identifies the conversation, originating response and receiving
turn. Source shows the saved XMD of that response. A file result shows the path,
returned text and any refused submission. **Recorded packet** opens its complete
delivered input. A Round receipt shows the delivered feedback, including any
waiting message. Its Round link opens the admitted entry on Output. For a packet covering several
Rounds, **Next link** selects the next admitted Round in order. **Back to
receipt** restores the receipt tab, scroll position and link focus.

An addressed reply shows the
exchange's linked entries and Output above **Saved turns**. A selected turn
shows the entry it admitted, its own Output, and its retained origin. Its row
is marked **this turn**. Turn labels wrap at narrower widths, with their usage
on its own line beneath them when enabled. Escape and the close control dismiss inspection. The Round and Draft focus shortcuts close a centre
inspection and reveal their requested controls. These readings can be opened
again after reopening the execution.

The **Round pane** in the centre names the entry and the scopes you are
reading as breadcrumbs and
shows that entry's source, execution state and results. At the live head of a
successful sequential Round, the reading starts with the admitted document.
A self-closing call gives its authored slot to the recorded definition. Each
line of the definition starts at the slot’s column plus its own indentation.
An authored pair keeps its opening and closing delimiters around its content.
The breadcrumb retains the complete entered path. Use `›` only between parts,
as in `Round 1 › Checkout › Totals`. The first name and `No Round yet` start
at the same column, without a leading marker. Each caller keeps its
surrounding text and pending instructions in document order.

A visible entered delimiter shows its call's state in its angle brackets:
cyan (`#7fd3e8`) while it runs, green after it returns and red when it fails.
Once the Round settles, its delimiters show the outcomes [its root result
recorded](#what-a-settled-entry-recorded-about-its-instructions).
Each innermost running instruction carries its own instruction marker. Running
instructions carry no active badge. During parallel work, the live reading
shows the current instructions in their authored source and uses the same
rail and full text width.

The document's text wraps at the pane's padded right edge. The execution rail
and authored indentation sit at its left, and no column is reserved for status
at its right. The rows keep their wrapping as an agent tool starts, runs and
finishes. The footer names that tool and the Round's status. A reported wait
shows waiting, and an exiting delimiter carries exit while it remains visible,
each at the right edge of its first display line when that line has room for
it. The rail's colour beside the delimiter shows either state at any width.

On return the occurrence keeps its Source line. Its rendered contribution
appears in Output in document order. Pending instructions and returned
values carry no badge.

The Round's Source shows a running Prompt's authored question. An inspected
Prompt can show its cleared reply prefix. Public tool activity appears in
the Round pane's activity row. An uncaptured
Prompt contributes its accepted final return, even when it differs from the
streamed text. A captured Prompt publishes its binding under the usual
expansion rules. Reading a Round performs no component or provider work.

Following moves the viewport only far enough to reveal the current instruction.
Manually scrolling holds the older visible line at its screen row as execution
advances below it. Activating a live breadcrumb name with the pointer or
keyboard opens the recorded Markdown in the same pane. When only the call
was recorded, the pane labels its verbatim source **Invocation**. The reader
keeps the source, focus, text selection and scroll through child return,
selected component return and Round completion.

While a reader is pinned — inspecting a definition or holding an older line
by scrolling — the standard button at the top right shows a static cyan
(`#7fd3e8`) **● running**. A reader following the live instruction sees no
button there, and neither does a reader of a running Round that has no
projected reading to follow. Hovering over the button or focusing it with the keyboard displays
**Follow running component** below it. Activating it follows the instruction executing at that moment
and resumes automatic following. The button then leaves, and keyboard focus
moves to the innermost breadcrumb beside it. On successful completion the button reads
**Completed**. When a source is pinned, activating **Completed** opens the
final Output. Once a Round has settled, its heading and the innermost breadcrumb
of a nested reading only name what is being read. Activating either gives it
focus and changes nothing else. Every name before the innermost one still returns to its own reading.
There is no full-screen Rounds catalog. **+ New Round** replaces that reading with an inset, outlined Executable
Markdown editor headed **New round draft**. Opening it focuses the field. At
72×20 it opens the Rounds view. An empty editor shows the muted
`Executable Markdown` placeholder. Enter inserts a line. The Sidekick
conversation and unsent Message remain available.

The editor highlights Executable Markdown with the reading panes' colors,
following a tag or fence from line to line and leaving unfinished source
readable. Highlighting changes no text, caret, selection or scroll position.

Immediately below the editor, the **Format**, **Discard** and **Submit** buttons
align right with one cell between them. Empty Format and empty Submit are disabled
and skipped by the keyboard.

These buttons, and the **Pause** and **Stop** of a Round at work, share one fill
(`#26343e`), which covers one cell on each side of the label. Without focus, Submit
is cyan (`#7fd3e8`), Stop is coral (`#c3756e`) and the others are light
(`#e6ecf0`), **Undo format** and **Resume** included. A disabled button keeps the
fill and its label is muted (`#495259`). [Focus](#what-the-emphasis-says) replaces
the fill and the label's colour, so no button changes its size or place.

**Format** indents the whole draft as [`xmd fmt`](./formatter-spec.md) does.
Nothing else formats it: typing, pasting, a Sidekick fill and a person's Submit
all leave the text as it is. Format is an edit by the person. Each end of the
selection keeps its place within its own line, and an editor scrolled by hand
keeps the same line at its top. Format leaves focus where it was. Source the
formatter cannot read stays exactly as written, and the refusal line names the
problem and its position after `Format:`. Source that is already formatted
stays as it is.

After Format changes the draft, **Undo format** stands in its place. It
restores the text, selection and scroll position from before, once. The next
change to the draft, from typing, a Sidekick fill, Discard or admission, brings
**Format** back.

Discarding an empty draft restores the prior Round reading immediately.
Discarding a draft with text asks `Discard draft?` with **Cancel** and
**Discard** in the editor action row. Discard clears the draft and restores
the prior reading. The next draft opens empty. See the
[Round editor acceptance scenarios](./round-editor.test.md).

While the editor is open, **+ New Round** is not on the screen. The timeline keeps
its row below the editor at every size, so an earlier
Round is one press away with the draft intact. Reading that Round brings
**+ New Round** back, and it reopens the same draft with its text and caret.
**Draft** stands beside **+ New Round** while unfinished text waits there.
Resizing preserves text, focus and caret.

Idle Submit admits the document once, closes the editor, and shows the
admitted work with the heading **Round n · running** before its first Output.
The bottom of the Round pane keeps the filled **+ New Round** button at the left
while the editor is closed, and **Pause** beside **Stop** at the right while a
Round is at work. While the editor is open, its actions stay directly below it.
The running status and its Pause and Stop controls follow in their usual places. With no Round at work the editor takes those rows:

```text
└──────────────────────────────────────────────┘
                      Format   Discard   Submit
● Round 2  git status --short                14s
                                   Pause   Stop
 1 ✓  2 ●
```

[One row above](#what-the-screen-says-the-execution-is-doing) names the Round at
work, what it is doing and how long the Round has taken. Both rows have one
cell of space at each edge of the pane at every size. The status marker and
the **+ New Round** button share a starting column, and the time and **Stop**
end in the same column. A long name shortens before it crowds the time. The
row, Pause and Stop leave when the Round settles,
including after a failure. A Round the Sidekick started shows the same rows and
stays linked from its Sidekick turn. Output appears on the same Round as it
arrives. A refused submission retains the draft. Sidekick
admission also consumes the submitted draft. Unfiltered Transcript
shows the round's numbered divider alongside the conversation rows.

The right column opens on **Sidekick**. Eligible Sidekick tabs appear between
**Sidekick** and **Bindings** in the current conversation. The narrow Sidekick
outlet offers the same Sidekick tabs. A selected Sidekick tab uses the reading area
above the shared Message composer. Fixed rows and fields appear in declaration
order. A list fills the space between the fixed parts around it, starting from
the top even when it is empty or shorter than its viewport. The live session
retains each tab's state and viewport position across selection, route changes
and screen attachment. An inactive or covered body offers no controls.

The bundled checklist contributes **TODO** to the tab strip. With open tasks, the TODO label includes their count, as in
**TODO 2**. With zero open tasks it reads **TODO**. The TODO tab shows the
shared checklist in the reading area, with Message and its actions below.
Bindings is available at the two three-column sizes.

A stopped or held Sidekick offers a filled **Start Sidekick** beside
the other fixed actions, with or without waiting messages. While an exchange
runs, is prepared or is still coming down, **Stop Sidekick** stands there instead.

The three-column workspace and the 72×20 views use filled buttons for
**Back to current chat**, **Start Sidekick**, and **Close**. **Close** sits at
the right end of a drawer's heading.
**Use saved instruction**, **Start new chat**, **Continue**,
and **Cancel** are filled buttons in the recovery conversation, with a blank
row above them. Recovery buttons sit side by side when they fit. Message
markers keep their brackets. The older layout keeps its bracketed controls.
When Stop holds waiting messages, the queue shows `Held · Sidekick stopped` in
gold; with nothing waiting, **Start Sidekick** alone says Sidekick is stopped.
Stop adds no separate notice, with or without a queue. It still cancels the
turn, resolves its waits and preserves recorded outcomes and execution work.
A reply failure shows
`Held · Sidekick reply failed` in gold.

A failed reply to a person's message reads `[S] × Reply failed`. A failed
automatic turn reads `↳ × Sidekick reply failed` under the Round it was
answering. `Couldn’t start the next Round` keeps its wording. The full
reason wraps below. The workspace has no failure overlay or repeated
status in the Sidekick header. Eligible **Retry**, **Start new chat**
and **Use saved instruction** are filled buttons below the reason, after a
blank row. Buttons share a row when they fit. **Start Sidekick** stays with
the composer controls. Each eligible failed message keeps its own **Retry**.

The control that shows Sidekick marks the newest unseen failure in the
current conversation with a red `×`. It uses the two cells reserved for
the amber `?`, which takes precedence while a question waits. The mark
clears when the failure's row appears on screen or Sidekick starts another
turn. Reopening a session shows the recorded failure without a mark.

Activating Sidekick while it shows `×` reveals the marked failure and
focuses its first available action. With no action, normal tab focus applies.
The composer keeps its draft. A new failure arriving while Sidekick is
already open never takes focus.

<a id="waiting-messages"></a>

While messages wait, a list directly under the line across the Sidekick pane shows
them in admission order, under the heading **Queue**.
Each message shows its origin, text and `X`, accessible as *Remove message*.
X withdraws its exact still-pending message. The list collapses when the final
message leaves. The queue has no tab or count.
An attached client receives an ACP `cancelled` result for its withdrawn prompt.

At 160×36, 120×30 and 72×20 the queue shows up to five, four and three fitted
rows respectively, as constrained by the available height. Those rows are never
part of more than two messages at 120×30, or of more than one at 72×20, wherever
the queue is scrolled. At 72×20 a queue of two or more messages therefore shows
one row at a time, and one waiting message can show three. Overflow scrolls
within the list. A row below the messages counts the ones out of sight each way:
`↓ 4 more` at the top, `↑ 2 ↓ 2 more` in between and `↑ 4 more` at the end. An
arrow without a number means that way holds only more rows of a message already
in view. There is no such row when all messages fit. A wheel tick moves at most
as many rows as the list shows, so no message is passed over. When the queue
holds two or three more rows than fit, a tick moves at most one row fewer than
that overflow, so the first tick from either end can show both arrows.

Message is the fixed entry of its keyboard region. The loop button, the composer action,
Stop, Start, `Jump to latest ↓` and the vertical group of pending X controls
belong to that same region, adding no Tab stop. Local navigation reveals a hidden neighbour before
focusing it. Wheel scrolls only the queue viewport, preserves focus and stops before hiding its
focused X. Fixed controls stay reachable during overflow. Background queue
changes request no focus and change no drafts, selection, timeline, filter or
route. Existing modal ownership contains the queue controls.

The accepted `160x36`, `120x30` and `72x20` compositions retain their geometry,
colour, focus, caret and wheel contracts. An inactive narrow outlet offers no loop
button.

Resizing the window is ordinary. Dragging a corner produces a stream of sizes,
and each one redraws the screen for the size that is actually there: the
execution you are in, the surface you are on, what you had selected and what you
had typed all survive it, and none of it ends the command. A size this REPL does
not support shows the refusal above and recovers when the window grows.

At narrow, the outlets the route did not select remain in the model and
are not on the screen: it is in no cell, in no target map, and no pointer reaches
it. What stays is the way between them: Sessions, Rounds and Sidekick are on the narrow workspace surface bar, because a screen you cannot leave is not one this route may put
you on.

The narrow Tab cycle is Surface bar -> routed content -> composer when present
-> timeline. The bar enters Sessions without selecting it. Explicit Sidekick
selection reaches Message when available. Bindings is absent. For continued
editing across narrowing and widening, see
[Focused Message across resize](./sidekick.test.md#focused-message-across-resize).
If resize removes focus, recovery enters surviving routed content, then the
bar. Widening retains the surviving
destination. Below 72x20 no controls are mounted. Recovery uses the routed
content's fixed entry and then the bar, without activating either.

A narrow frame has no inspection column, so the bindings and the recorded
questions are not on it in any sense — not drawn, not something a pointer can
reach, and not a stop Tab or Shift+Tab visits. What a wider window shows there,
the narrow one does not pretend to offer. Answering a question at that size
therefore leaves you on the entry the answer belongs to, which is a control you
can see, and the Rounds list moves as far as it has to for that entry to be showing.
Which entry and which scope you had selected does not change, and a wider window
shows the record itself again.

The live screen reserves no row for the location. The restoration screen
previews the reopen command when available and otherwise shows the location.
On exit the CLI prints the full command on an indented line beneath the reopen
label. It supplies the final saved location as one single-quoted shell
argument, preserving the `?`, `&` and `=` used in the route. When the launch
options are unknown, it prints the quoted saved location and states that the
reopen command is unavailable.

An explicitly invoked compiled executable reopens through its absolute
executable path. A bare `xmd` invocation retains the `xmd repl '<location>'`
form when the first executable on the host's absolute PATH search resolves to
the running binary. This form uses the caller's PATH when pasted.

The installed `xmd-dev` launcher supplies its absolute invocation path and
fixed Deno launch profile. It and the repository's `deno task xmd` pass `--quiet`
to Deno, suppressing Deno's progress writer while the REPL owns the terminal.
The installation example records the default checkout in the launcher.
`XMD_DEV_ROOT` selects another checkout. The reopen
command pins the checkout and Deno executable used for the original launch. The
repository's `deno task xmd` declares its fixed Deno profile in the task
definition. Its reopen command preserves the task's runtime flags and
launch directory. A direct
Deno invocation whose flags are unknown reports no launch command. Missing or
inaccessible launcher evidence has the same result.

The installed `xmd-dev-bun` launcher runs a checkout's source with the `bun` on
PATH. It disables package installation and `.env` loading, and names the
checkout's `bunfig.toml` by absolute path, so the directory it starts in
configures neither. The installation example records the default checkout, and
`XMD_DEV_ROOT` selects another. Bun reports its own runtime flags, so the reopen
command names the Bun executable, those flags and the checkout's entrypoint
directly. It needs no launcher, launcher variable or `bun` on PATH, and runs
from any directory.

Source text, provider output and event origins are shown as written, URLs
included.

At a frozen position the timeline still numbers the whole recorded order, which is
the one thing on this screen not read at the selected prefix. The Rounds after the
selected position are where a reader can go next, so a timeline that stopped at
the selection would number the part of the file they had already reached. A Round
inside the selected prefix shows the outcome it had reached by then, and a later
one shows its number alone.

The newest number returns from any frozen position to the head. The other numbers
are inert there. An exact retained position is reached through a saved location
that names it, or through a recorded Sessions turn that selects its own marker. No
control lists the positions. Under a modal every number is inert.

A saved location may name `+history`, the drawer earlier versions opened over a
frozen position. It still decodes and spells exactly as written, and every
other member it names is resolved, or refused, exactly as without it. The
segment opens nothing, so the screen shows the frozen reading it names and
every location the screen prints afterwards omits it.

The timeline and the content are one reading, taken from one acknowledged array and
carried together through the frame. Nothing on this screen pairs a prefix with
a timeline the file no longer has: a record retained while the terminal is being
measured changes the next reading, not half of this one. Where that reading
cannot be built at all, because the file holds a record this process can no
longer read, the whole screen is the refusal — not a timeline standing beside a
prefix that still looks plausible.

An action row holds its controls side by side, each
as wide as its own label so a pointer on one reaches that one. Order is priority:
a control that will not fit whole is not drawn at all rather than drawn half off
the row. It is not there in any sense — not a cell, not something a pointer can
reach, and not a stop Tab visits — because a control you can neither see nor hit
is worse than one that is honestly absent. The controls it keeps are the first
ones in that order, without exception: where a wide control will not fit, a
narrower one after it is left out too, so the row you read at one size is a
prefix of the row you read at a larger one and nothing moves under your hand.

Every row says what it has room to say. A row is as wide as the region the frame
measured for it, and so is its text: a name nobody bounded — a prompt, a root, a
tool call — is shortened with an ellipsis so that what the row is *about* stays
on it. A turn keeps its state, a retained grant keeps its outcome, an entry keeps
its outcome, and where a row is too narrow even for that, the fact survives and
the name keeps whatever is left in front of it. What the row shows is shortened;
what the product holds is not, and the whole of it is still in the record, the
transcript and the drawer that shows it.

What fits is measured rather than counted. The screen asks the terminal how much
room each region actually has — with every scrolling list empty, but with the
headings, fixed actions and the complete labels in place — and only then
decides which rows and which controls exist. So what you can see, focus and click
are the same set, at every size, and a row the frame has no room for is never
described as though it had somewhere to be.

Action refusals stay beside the controls they concern. Field errors stay
with their fields. The timeline is the last
row, and only its divider stands between it and the round bar.

## What the screen says the execution is doing

The workspace top bar starts with **XMD REPL**, two empty cells, and
**←** and **→** in one filled block. Each arrow has a three-cell click
and focus area. Inactive arrows are dimmed and keep their fill, including
while a modal owns input. When Sessions and Transcript are folded, two
empty cells separate the block from the reopen button.

At the narrow size the view switcher stays at the right end of the same
row: Sessions, Rounds and Sidekick, in that order. A divider underneath
marks the selected view. Two cells after Sidekick hold an amber `?`
for a waiting question or a red `×` for an unseen failure, so the switcher
keeps its place. Tab reaches the switcher first, digit 9 reaches it
directly, and **XMD REPL** stays last in the cycle.

**+ New Round** belongs to the Round pane, so at the narrow size only the Rounds
view shows it. Digit 4 goes there from the other two. Each view starts directly
below the top bar, and nothing is ever added above its tabs. A Round's question or
permission request adds no row to any view: **Answer** is in the timeline.

What a Round is doing is said once, on the row above the Round's
actions. It names the Round and what it is doing now, and ends with how long the
Round has taken.
Where three panes are drawn, a divider across the pane stands above it and a blank
row below it:

```text
─────────────────────────────────────────────────────
● Round 2  deno test --filter repl · 40s      1m 02s

  + New Round                          Pause   Stop
```

A question and an opened event leave all of these rows in view. At 72×20 the row
stands directly above the actions, with neither. With nothing to say, the row, its
divider and its blank row are all gone, and only the actions are left.

What it is doing is the active agent tool's own label where a tool call is running,
otherwise the innermost component being expanded, such as `Checkout › Totals`. A
command written in the document reads `Shell`: its interpolated text has not been
through disclosure, and the Round's source shows it. The row stays while an older Round, a
saved step or the editor is on the screen, and keeps naming the Round at work. Nothing
else in the Round pane repeats that the Round runs.

| the row says | when |
| --- | --- |
| `● Round 2  preparing` | the document is being validated, before the Round exists |
| `● Round 2  git status --short  14s` | the Round is running, and this command has run for less than 10 seconds |
| `● Round 2  deno test --filter repl · 40s  1m 02s` | this command has run for 10 seconds or more |
| `? Round 2  Waiting for your answer · 3m 10s  24m 02s` | a question is unanswered; **Answer** is in the timeline |
| `? Round 2  Waiting for permission · 10s  17s` | a request is undecided; **Answer** is in the timeline |
| `‖ Round 2  Pausing… · 10s  15s` | a pause was asked for and is not yet held |
| `‖ Round 2  Paused · 5m 00s  29m 20s` | expansion is held |
| `● Round 2  settling  29m 31s` | the outcome is recorded and the Round's work is still coming down |
| `Round 2  unfinished · no successor can start` | the Round reached no outcome and nothing holds it |
| `Reading history  Send unavailable · 2 is live` | a frozen position is being read; the newest number returns |

<a id="elapsed-time"></a>

The time at the end of the row is the Round's. It counts from when the Round started,
after its document was validated, through every wait and pause, and does not start
again when the work changes. The time after a dot belongs to the words before it: the
command from its first report, the component from its entry, the question or permission
request from when it was asked, and `Pausing…` or `Paused` from when that state began.
It is shown from 10 seconds on, so quick work does not flicker. `running` and `settling`
have no time of their own.

These starts are kept in memory by the process that saw them, and nothing saves them.
A Round that an earlier process started shows no time for the Round. A question that
is asked again after reopening counts from then.

| how long | while it runs | |
| --- | --- | --- |
| under a minute | `0s`, `42s` | whole seconds |
| under an hour | `1m 05s`, `22m 12s` | seconds take two digits |
| under a day | `1h 05m`, `23h 40m` | minutes take two digits, and there are no seconds |
| a day or more | `1d 03h`, `2d 11h` | hours take two digits, and there are no minutes |

A time that has stopped is written the same way without a zero at its end, `3m 14s` or
`30m`, and as `<1s` under one second. Text that a command or document prints keeps its
own times.

A time at the right end of any row belongs to whatever starts that row, and a time
after a dot belongs to the words before it. The [Sidekick conversation](#round-links-and-current-prompt-status)
follows the same rule. A Submit receipt keeps its exact seconds, because it is data
Sidekick reads and a Round can take less than one.

A time is drawn whole or not at all, always in grey (`#7b858d`). Where the running row
is too short, `Waiting for your answer` and `Waiting for permission` become `Waiting for you`, and the name of a command
or component ends in `…` while at least 8 cells of it are left. The time after the dot
goes next, then the rest of the words, and the Round's time last. At 120×30 a waiting
Round's row holds its whole time beside `Waiting for you`.

A running Round's row is in the running colour, and one that waits or is paused is
in the waiting colour. At 72×20 the row belongs to the Rounds outlet. The timeline
marks the Round and holds **Answer** in all three outlets.

A refused action shows its reason and any recovery on one red line beginning
with `×`. Fit the text to the pane, ending with an ellipsis when it runs long.
A refused Sidekick action or message takes the last conversation row directly
above the divider. The divider, queue and controls stay put. A refused Round
action uses the blank row directly above the Round buttons. Where there is
no gap, including at 72×20, it takes the preceding content row instead.

The notice belongs to the view that owns the action. Switching views hides
it and returning shows it again if it is still current. A subsequent action
can clear or replace it, and a readiness refusal expires when readiness changes.

**Readiness is read from the file and from this process together.** The durable
side cannot answer it alone: a root close is recorded the moment a document
settles, while the task that produced it is still coming down, and a submission
taken in that window has nowhere to go. So there is a state between "settled" and
"ready" — the close is retained, the entry's task has not been joined, and no
successor may start yet. It resolves without anybody typing: when the teardown
finishes, the row above the actions leaves and the newest Round carries its
outcome on the timeline.

The states a person can tell apart: no entry yet; an entry running; an entry
waiting for an answer; an entry waiting for a permission; an entry whose close is
retained while its teardown finishes; an entry admitted that never reached an
outcome, which no successor may follow; and a settled execution ready for the next
entry. A frozen position is its own state and says so before any of them.

**A refusal that was only ever true of a moment stops being shown.** When the
readiness refuses a submission it says why, keeps the draft exactly as it is,
starts nothing and appends nothing. When the entry it named finishes, that refusal
goes rather than contradicting the sentence above it. A document that cannot be
admitted and an answer a schema rejected are refusals of the thing itself: they
stay until the thing changes, and the schema's complaint stays under the field it
is about rather than with execution readiness.

The session marks readiness refusals when raising them with a namespaced,
nonenumerable own property carrying its normalized sentence. Across loaded
copies, the screen obtains both classification and displayed text from that
same mark, never from a writable error name or an independent member.

**A failed entry says what it failed with.** The Round's heading carries
`× failed`. Its Output follows the same rules as any other Round's and ends with
the reason the Journal recorded, introduced by `failed: ` and wrapped to the pane.
The reason comes last, after the rendered text and any command output shown there,
whether the Round just failed, is an older one or was reopened from the file. The Output adds no section of its own for the task or for an agent's last
message. An entry that did not fail is given no failure text.

**A waiting permission is presented, not decided.** Permission belongs to
Sessions. A live request that needs a person opens the Sessions permission drawer
on a free screen and changes neither the draft nor the history position. Under
another modal or over unfinished text it is offered as **Answer** in the
timeline. The current input stays in place until the person opens the request.
Opening the request leaves it unanswered. The control that answers
it is the one Sessions already had.

**A frozen position says what it cannot do.** It begins by naming itself, states
that submitting is unavailable there, and offers the way back to the head as a
control on the screen. The live head's status does not reach it — not what is
running, not what is waiting, not what could be paused — because a prefix is a
reading of the file and the head is not part of it. The draft belongs to no
position and is unchanged.

None of this is retained. The status, the guidance and the emphasis are computed
on the way to a frame from the resolved view; they are in no location member and
no record, and replay neither produces nor consumes them. A cold reopen shows the
same state because the file and the location say the same things, not because
anything stored what a previous process was displaying.

## What the emphasis says

Every row of this screen is drawn as the thing it is. What a run produced stands
ahead of the facts about the events that produced it; an entry that closed `ok`,
one that closed `err` and one still running are three different readings rather
than three spellings of the same one; a question nobody has answered yet reads as
waiting; and a retained position reads as history until you return to the head.
A drawer says which kind of reading it is showing before it says which one — a
binding, a recorded answer, a permission request — and separates what a field is
called from what it means from the value you are editing. Whatever acts carries
the same surface wherever it is, in a drawer or in the footer, so you can tell
what you can press from what you can only read.

The columns are told apart by more than what is in them. Each pane carries its
own surface across every cell it holds, a continuous one-cell rule parts it from
the column beside it, and a pane with a title draws that title on a surface of
its own — so the band naming a column reads as the chrome above a reading rather
than as the first line of it. The rule between two columns and the rule that
closes a header or opens the footer are different readings and are drawn
differently. A header's own edge is a row of the screen, taken out of the band
the title sits in and measured there, so a column with a title holds one row
fewer of its reading than a column without one — and the timeline keeps its row
at every supported size, because that edge is the header's and not the timeline's.

A fill in the focus colour, cyan (`#7ed3e8`), means that a control has focus, and
nothing else has that fill. What is open, chosen or current looks different:

| Control | With focus | Current, without focus |
| --- | --- | --- |
| Tab, the narrow view switcher included | Cyan fill, dark bold name | Bright bold name, no fill, and a cyan line on the divider below it |
| Button or link, **Answer**, **Stop** and **Submit** included | Cyan fill, dark bold label | |
| Round number | Cyan fill, dark bold number | Blue fill, bold number |
| Row, such as a binding, a todo or a checkbox | Blue fill, bold text, a cyan edge in its first cell | Blue fill |
| Value in an answer form | Blue fill, bold text, a cyan edge in its first cell | `◉` in cyan, no fill |
| Text field in a form | A cyan edge, or a red one once its answer was refused, and the caret | |
| Message box and Round editor | A cyan outline and the caret | |

An open tab keeps its line while it has focus. A number that is both current and
focused looks like any other focused number, and the Round pane's title says which
Round is open. **Answer** and **Answer Sidekick** are amber (`#d3a347`) with dark
bold text until they have focus. The cue is the same after Tab, Shift+Tab, a click
and a direct shortcut.

A fill covers one cell on each side of the label, and an edge takes the first cell
of its row. A control keeps those cells free whether or not it has focus, so
nothing moves when focus arrives or leaves. In colour, no label is underlined to
show focus.

When color is enabled, the REPL asks the terminal for its default background
using OSC 11. The first valid RGB response selects the palette for that
connection. A background with relative luminance above 0.179 selects the light
palette. The display uses the dark palette until a response arrives and stays
dark if the terminal sends none. A reply is terminal metadata, so it never
becomes a key or draft text. The light palette preserves layout and uses
separate colors for waiting text, lines and buttons. Filled focus controls use
white ink in light mode. `NO_COLOR` disables the query and both palettes.

Pane tabs use initial capitals, including Sidekick, Todo and Bindings. The
current tab uses a bright bold name and an underline on the divider, while
other tabs use muted text. Round headings use bright bold text. Successful
completion has no status beside the heading.

`NO_COLOR` turns colour off. The screen writes no colour at all when the REPL
starts with that variable set to anything but an empty value, and ordinary colour
when it is unset or empty. It is read once, for the whole session, and it changes
only this screen: not the text a command prints before or after it, and not the
environment a document's commands get. A label with focus is then bold and
underlined, on the label itself, while an open tab keeps its bold name and the
line on the row below it. A focused row keeps the edge, a chosen value keeps its
`◉`, and a caret or a selection swaps the terminal's own two colours, which is how
a text field, the message box and the Round editor show focus. No size, row or
column differs from the screen in colour. The REPL asks the terminal nothing
about colour: one that ignores colour while `NO_COLOR` is unset gets the ordinary
screen, where only bold text and the edge of a row are left to show focus.

Source and JSON are read character by character. In a draft, in a read-only
source row and in the source a question shows you, a heading, the characters that
open and close a tag, a tag's name, an attribute's name, a quoted value, the
braces around a reference and what the reference names are each drawn as the
thing they are; and a binding's or a recorded answer's complete value shows its
keys, its strings, its numbers, its booleans, its nulls and its punctuation
apart. Reading is all it is. Nothing is validated, evaluated, rejected or
rewritten, every character you typed is still there — a half-written `as="ans`
included — and anything the screen cannot classify reads as ordinary source. Nor
is anything guessed at: a value is read as JSON because this product serialized
one, not because some text happens to begin with a brace.

A reading of this screen with the colour thrown away loses nothing it needs. An
outcome is spelled `[ok]` or `[err]`, a selected row keeps its `*`, an open tab
keeps the line under it, a focused control is bold and, with `NO_COLOR`,
underlined, the round bar says `draft` while the editor is open, and every state the emphasis
distinguishes is also said in words. The emphasis is how the screen is read
quickly; the text is how it is read at all.

## Sequential entries, and nothing else

One execution admits entries in submission order, one at a time, into one
append-only journal. There is no concurrent entry, no submission queue, no fork
from a history position, no renaming, deleting, reordering, importing or
exporting an entry, no snapshot and no sidecar file. Two processes writing one
execution is unsupported. Before appending each entry record, the writer
checks the journal against the acknowledged file identity and bytes and appends
through the descriptor it checked. A detected change or unreadable historical
range refuses further readings and appends in that session, including appends
from an entry already running.

An entry's segment begins at its root `import_component` admission and ends at
that root's Close; only the final segment may be unfinished. Before projecting
any entry, the whole acknowledged prefix is partitioned and validated. Work
before admission, nested or repeated admission in an unfinished segment, a
Close without an open segment, work between Close and the next admission, a
second unfinished segment, or a segment the entry reader cannot parse refuses
the model whole rather than yielding a partial catalog.

Each execution receives a private view of exactly its segment. It delegates
appends to the physical stream and advances its acknowledged state only after
append acknowledgement. A closed or nonfinal segment cannot write. Repeated
root names and coroutine IDs therefore cannot correlate across entries. The
CLI owns the range and marker conversion; core receives no physical offsets and
`DurableStream` gains no physical-offset API. Later entries namespace their
segment-local markers by entry key; the first entry's existing marker spelling
stays unchanged.

A retained file operation's name is the digest of record version, operation
kind and complete authored request, without filesystem canonicalization for
naming. Equal requests share a name and are distinguished by durable-engine
position within that entry's segment, never by searching names or adding an
entry label to the record.

The Sessions surface presents the Agent work every entry did, in its own
**Entry agents** section, and an execution with no Agent work has one that says
so. The **Sidekick** section beside it is that execution's chat history, which
is not entry work and has no entry position.

## What this process is doing, element by element

While an entry runs, the screen can say where each element of it has reached:
entered, active, waiting, exited, and then settled, failed or cancelled. An
element that has returned stays in exit while its own cleanup runs, because
that is where it is — a component with a destructor has not finished until the
destructor has.

Waiting is counted, not guessed. An element waits when something it is actually
waiting on says so: a question nobody has answered, a permission request the
turn that asked for it owns, a hold the expansion controller is keeping. A
request nobody answers releases its wait when its scope goes, and decides
nothing on the way out. Each of those removes itself when it resolves, opening and closing a
drawer changes none of them, and ordinary suspension is not waiting at all. Two
questions at once are two waiting elements rather than one screen that is busy.

All of it is this process's, and none of it is written down. A cold process
reconstructs none of it, a reading frozen at an earlier position shows none of
it, and an entry that finishes takes its own with it. Source that is still on
the screen and a record the history retained prove only that something was
written and something was recorded — never that anything is running now.

## One entry, read as output and then source

Marked input is projected before command bytes enter the entry’s output buffer or undergo control escaping. The producing entry owns that privacy operation through provider cleanup after root Close and through Stop/join, preserving channel routing, selection and drafts.

Selecting a Round shows its admitted Source and its Output together. A
completed Round selected from Transcript focuses its retained Output. The
timeline opens the Round at Source and keeps focus on the number.

The canonical addresses use the Round's entry path with `view=source` or
`view=output`. Reopening either selects the same Round and directs focus to
the addressed reading. The next-entry draft stays available when the reader
returns to the editor. Opening a completed Round performs no evaluation.

In Source the admitted program stays visible throughout execution. A settled
step keeps its authored line. Source follows an active step just far enough
to show it.

Output places rendered text in document order as it becomes available. A
finished child of a running container appears immediately in its authored
position. Parallel children keep their authored order regardless of their
completion order. Several runs of the same step appear in run order at that
step's position. The Round keeps the same pane and heading through settlement.

With one step running, Output follows its latest line until the reader scrolls
away. Returning to the end resumes following. With several steps running,
Output holds its position. Rows arriving above the viewport preserve the
screen position of the rows being read. Settlement keeps that position.

A Round still rendering nothing leaves the Output pane open. A settled
root that rendered nothing says `No rendered output.` and gives its outcome.
A frozen prefix with no retained output says `No entry output recorded at
this checkpoint.` It never reads from a later position or the live head.
Nested and inspected readings keep their own Source and Output behavior.
Output text is drawn as [written Markdown](#written-markdown-in-output-and-in-the-chat).

Output shows what the document prints. A bound value contributes only where
the document renders it. The Round's terminal failure reason comes last.
A document whose prose contains the word `failed` retains its recorded outcome.

Ordinary `exec` stdout and stderr stream under `Command stdout` and
`Command stderr` at the originating command's position. Separate commands
keep separate streams even when their bytes arrive at the same time. When
`<Output>` selects the rendered text, command streams outside the selected
regions keep their positions relative to the selected text. The channel
labels follow received order within each command. Long lines wrap in
the same scrollable reading. Blank lines and partial lines remain readable.
Forwarding adds nothing to the root result. A command bound with `as` displays
what the document explicitly renders. A `<Let as>` capture hides stdout
and forwards stderr. `silent exec` displays neither channel.

If a child of `<All>` fails and the parent emits no text, the child text the
reader has already seen stays visible and dimmed under `Not in the final output`.
Command streams keep their ordinary styling. Copying Round Output omits the
dimmed text. This presentation preserves the Round's returned and saved output.

Command text is inert before measurement and drawing. LF separates rows; other
C0 controls, DEL and C1 controls appear as ASCII `\xNN` escapes. Cursor motion,
clearing, OSC and terminal mode sequences therefore remain readable text. The
same conversion applies to rendered Output outside the terminal passages
described below. Captured values, retained channel strings and source bytes
remain intact.

Colour and weight are the exception, because they are how a test run marks what
failed. Command stdout and stderr, the reason a failed entry ends with, and
rendered output outside terminal passages read each SGR sequence (`ESC [`, digits and semicolons, `m`) as
a style and leave the sequence out of the text. Rendered output is an entry's
Output — live, settled and reopened — the first Output line a Round shows in
the Sidekick chat, and the agent's side of the chat: its previews, its replies
and what an unfinished or failed turn had said.

| SGR | Drawn as |
| --- | --- |
| red: `31`, `91`, `38;5;1`, `38;5;9` | the failure colour |
| green: `32`, `92`, `38;5;2`, `38;5;10` | the success colour |
| gray: `90`, `38;5;8`, `38;5;232` to `38;5;255` | the metadata colour |
| bold: `1`, ended by `22` | bold |
| reset: `0` or no number, and `39` for colour alone | the text's own style again |

Any other SGR number draws nothing, and another foreground colour ends the one
in force. A style runs across line breaks until something ends it, and each
command section, each reason and each body starts without one. The styles lie
over the roles written Markdown gives the same text. Under `NO_COLOR` bold remains and
the words, counts and times are the same. Copying the reading copies the text
drawn; the recorded output keeps the sequences.

A line in a Round's authored Output body containing only whitespace and one or
more direct `{name.stdout}` or `{name.stderr}` references to bound shell results
from that Round is eligible to render as terminal output. The evaluator
identifies the references before interpolation. The adjacent captures on
that line form one terminal passage in authored order. Inline references
surrounded by prose, references inside code examples, computed strings,
and values inherited from another Round keep the ordinary Output rules.

Each terminal passage starts at column zero in its own terminal buffer. Tabs
advance to eight-cell stops. LF and CRLF end a line. A bare carriage return
moves to its start and successive text can overwrite or erase that line.
Terminal controls affect only that passage. The renderer consumes logical
lines without the emulator's soft wraps and fits them to the Round pane.
It renders terminal text as preformatted runs, separate from Markdown.
Common ANSI attributes and standard, indexed and RGB colours are preserved.
The base sixteen colours follow the active theme. Under `NO_COLOR` colours
are omitted and text and supported attributes remain. The engine registers
no host effects. Its formatter output is decoded to text and styles before
drawing.

Live and settled Output use capture boundaries that refer to the displayed
text after output filtering. When filtering or protected input handling
rewrites a passage or invalidates its boundary, the affected passage falls
back to the ordinary reading. The REPL retains optional, validated boundary
metadata with a settled Round, and reopening uses that metadata. Older
Rounds with only an Output string keep their existing rendering. When
resource limits or unsupported formatter output prevent a projection, the
REPL says so beside the affected passage and shows it under the ordinary
Output rules. The recorded Output string and raw inspection keep the
original text under the existing disclosure rules.

Rendered output can also hold a log whose escapes were already spelled out as
`\x1b[31m`. It reads that spelling as the same style, and the two spellings are
one run of styles in the order they were written, so a reset in either ends a
style the other began. In a Markdown code span or fence, or after another
backslash, the spelling is an example and stays as written. Indented lines are
not an example: a test report indents its diffs and nested steps, and their
spellings are read like the bytes would be. Command stdout and stderr read only
the escape bytes, so a command that prints source shows the source. Source, a
person's messages, recorded packets, step snapshots and raw inspection read no
terminal styles.

Source is the exact text the entry admitted. Beside each row is a rail saying
which region the row is in, and against the pane's right inner edge is the
reading of the element that owns it — glyph and word together, so the reading
survives a reader who cannot tell two of these colours apart. Only the first
row of each delimiter carries one: a tag written across several rows is one
element, not two phases.

Nesting comes from where the delimiters are, and from nothing else. An element
whose span lies inside another's is that one's child; one that merely follows it
is its sibling.

A document that writes one element inside a `<Loop>`, or writes the same element
twice, makes several *calls* of it at one position. Each is its own reading, in
its own group, in the order they were observed: showing only the last would say
the earlier ones never happened, and one badge for all of them would say several
calls were one. An element nothing was observed of is read once, unobserved. Source nothing has been observed in gets the rail that means
exactly that, and acquires no phase from retained syntax.

An `<Evaluate>` that admitted a generated fragment shows that fragment where its
producer was written. The enclosure bytes stay exactly as authored and only what
they enclose is replaced, so the tags a reader sees are the ones in their file; a
self-closing one keeps its row and the fragment sits underneath it. The fragment
keeps its own offsets, because those are the only ones its own recorded
positions were ever counted in. A refused, absent or ambiguous admission keeps
the producer: nothing is matched by name or by sibling order.

Replacing what is displayed rewrites no submitted source and no record.

### Round links and current Prompt status

Each round appears beside the Sidekick message that submitted it. An active
round has one teal `Round N · ● running` heading with a green `[R]` chip on a
14% green tint. A settled Round keeps its number and shows its outcome,
for example `Round N · ✓ completed ›`. A Round that waits for a person says so in
amber: `Round N · ? waiting for permission` or `Round N · ? waiting for your answer`. A Round with recorded Output shows
its first nonblank line after its activity and before its receipts, in the
terminal styles its Output draws that line in. The preview
fits one terminal row and ends in an ellipsis if further lines or cells remain.
While a Round runs, waits or is paused, its heading ends at the right with the
[Round's whole time](#elapsed-time), in grey. The time is left out when this process
did not see the Round start. A completed or failed Round keeps its time there,
[frozen](#elapsed-time) once the Round's work has come down, such as `3m 20s`. The
time is the process's own and is not saved, so after a reopen the Rounds from before
have none. An interrupted Round's heading has no time.
Clicking the heading or pressing Enter while it has focus opens that round
to show its complete Output, including on the narrow surface and after reopening.

Each pending native permission request stays under the Round that submitted it,
including when another message arrives. The Round's status rows come first and stay
together: the agent's activity and the component path. The request
follows, with one blank row before it. It shows the whole command the agent
wants to run (or the request's headline when there is no command) in white, with a
grey line at its left on every row it takes. After another blank row its filled
**Answer permission** button opens the live request.
When delegation is available, **Let Sidekick decide** sits beside it on the same
row. The command and the buttons start at the same column as the status rows. One
blank row separates the buttons from whatever follows: another request, or the
Sidekick's own row. If delegation fails, the reason appears directly below the
command or headline, before the blank row. At 72×20 there is no blank row between
the command and its buttons.

The buttons are offered only while every row of their command or headline is in
view, because **Let Sidekick decide** acts at once. Otherwise their row stays blank,
so nothing moves, and neither the pointer nor the keyboard reaches them. They come
back with the command. A command taller than the pane never offers them, and
**Answer** in the timeline opens every request, whatever is in view. When a button that
has focus is hidden or scrolls out of the pane, focus goes to its command's row if
that is in view and otherwise to the conversation, never to another request's
button. The command's row is a stop only then; Right goes from it to the buttons
once they are offered.

Once this process settles the request, the submitting exchange shows which
choice was made and whether the person or Sidekick decided it. None of these
lines is retained.

During sequential Round work at the live head, Sidekick chat shows one read-only
component path under the running Round that belongs to the displayed exchange,
directly below the agent's activity. The line joins the
ancestors with ` › ` and ends with the [time](#elapsed-time) since the deepest
active component's entry, after a dot and from the first second.
Known Agent and Session display names appear in parentheses. When a child exits, the parent uses its original entry time,
including the time spent in the child.

A component invoked directly in the Sidekick response shows its path in that
reply beside the whole-turn working indicator. Its timer starts at the host's
component entry. The line clears when the component exits, and the working
indicator continues for the rest of the turn. A running Round associated with
the reply supplies the component path while the Round is executing.

The path follows the execution owner's component phases. A live Round shell from
the shell process operation appears as **Shell** under the executing component
or the Round. A provider shell appears under the exact Prompt that receives
its explicit [paired shell observations](acp-client-spec.md#live-tool-activity).
The line contains only ancestry, labels and elapsed time.

The running round has no Prompt status row until its first canonical Prompt begins.
At the live head, the heading has one read-only child per observed Prompt, in
the order the Prompts began. Each muted row begins under the first letter of the
heading and shows the agent, logical session name when reported by the provider,
activity and its [time](#elapsed-time) after a dot, from the first second.
At 72×20 each row fits on one line and elides long text while keeping the elapsed time visible.

Waiting begins when the canonical Prompt begins. The first nonempty text delta
changes the waiting label to `streaming` and keeps the Prompt’s elapsed time.
Further text keeps the same stage. An eligible
[ACP activity event](acp-client-spec.md#live-tool-activity) shows its label,
including `Working` when supplied, and takes precedence over streaming text.
The REPL uses receipt time on its frame clock. An update with the same current
call ID replaces the label and keeps the start time. A different ID resets it.
Overlapping Prompts track these values independently.
The REPL schedules timer redraws while the conversation window is visible.

`Completed`, `Failed`, and `Stopped` replace the current label and freeze
its elapsed time, including when that stage was waiting. Publication supplies
the canonical outcome and keeps the duration frozen at the provider's terminal
event when one arrived. Entry Stop freezes unfinished Prompt rows when it begins
stopping the entry. A sibling already terminal keeps its outcome and duration. The
open REPL keeps each frozen Prompt row beside the originating Round through
cleanup and subsequent submissions. The cancelled-entry Close
and the absence of an interrupted Prompt publication are unchanged.
Status has no history position or focus target and is absent on cold reopen.

### Written Markdown in Output and in the chat

An entry's rendered Output and a Sidekick conversation body are drawn as the
Markdown they were written in, by one display rule. In the chat the rule covers
a person's message and the Sidekick's preview, reply and unfinished attempt. The
speaker, origin, status and gutter in front of a body are not part of it: the
body is formatted first, so a heading or a fence can begin on its first row.
In Sidekick chat, `[U]`, `[S]` and `[R]` use the chat surface and differ
only in ink. Person markers use the heading color, Sidekick markers use blue,
and Round markers use green. Queued person markers use the same style.
Continuation lines align with the first line of the body.

Conversation and queued origin markers share a column. Text starts four cells
after the opening bracket. Paths, Round activity, waiting text, receipts and
wrapped continuations start in that text column. Receipts immediately follow
the last child or heading. The arrow, `[X]`, label and continuations use muted
grey. Clicking any fitted row of a receipt opens its saved feedback. Each receipt
has one keyboard stop, on its first row. Adjacent top-level messages, including
Round headings and replies within one exchange, have exactly one blank terminal row between blocks. A block ends
after its last child. Consecutive receipts occupy adjacent rows. Blank lines
at a message boundary collapse into that spacing. Paragraphs, lists, tables
and code retain their internal Markdown spacing. Round headings use “completed”
and “running”. The workspace readiness line, Round breadcrumb, compact Round heading and waiting text use the same Round terminology. A populated queue has a
“Queue” heading and a separate removal control at the right of each message.

A heading is drawn as its text in the source-heading style. Strong text is bold,
emphasis is italic and a link is underlined, each in the colour of the text
around it; inline and fenced code take the code colour. An ordered item keeps the
number it was written with, a bullet is drawn as `•`, and an item's further
lines and nested items are set in under its marker. A task item's marker, its
`[ ]` or `[x]` and the start of its text share one row, tight, loose or
ordered. A reference is a link only where the body defines its label. A bare
web or mail address is drawn as written.

Rendered entry Output and settled Sidekick replies show an inline or resolved
reference link to a validated web destination as `label (URL)` in every
terminal. When the visible label is the URL, it appears once. The URL is
ordinary text without a terminal hyperlink or an action. It fits with the body,
including across rows when it exceeds the pane width. A single-row destination
can be selected using the terminal's text selection. For a wrapped URL, copy
the visible fragments in order or use raw inspection for the original Markdown.
Terminal selection across rows can include newlines, padding or neighboring
pane text.

The destination must be an absolute HTTP(S) URL with a host. Markdown
backslash escapes and surrounding angle delimiters are removed before
validation. A destination with controls, whitespace, or a Markdown character
reference remains hidden. Invalid and non-web destinations and links in other
chat bodies keep their existing label display.

An emphasis run of more than 256 consecutive `*` or `_` characters stays
literal. An inline section with more than 1,024 of those characters in shorter
runs draws its emphasis markers as written. Other inline constructs in the
section keep their formatting.

A fence is drawn line for line. Its delimiter rows stay, as punctuation, and its
payload keeps every indentation, blank line and line break, with any Markdown
inside it left unformatted. A fence that has not closed holds everything after
its opening row, and indented code is drawn the same way. Raw HTML, a
component-like tag, an image and a delimiter that never closed are drawn as the
text they are. Each written line stays one logical line, so text with no
Markdown in it is drawn line for line in the body's own style, and the measured
wrapping in [Everything on this screen was measured](#everything-on-this-screen-was-measured)
fits every row.

A table in a chat body or Round Output is drawn as columns laid out in the
measured room of its own pane, behind the same gutter, lead and container
prefixes as the rest of the body. The layout replaces the Markdown pipes and
delimiter row. Header cells are strong, each cell uses the surrounding body's
Markdown formatting, and escaped pipes appear as pipes. A rule follows the
header, columns are separated by `│`, and each column follows its delimiter
row's alignment. A short row is filled with
empty cells, and a long row's extra cells stay as columns of their own. Each
column is as wide as its widest cell where the room holds them all. Otherwise
the narrow columns keep their width, the others share what is left, and a long
cell wraps at word boundaries inside its own column. Once any body row takes
more than one line, rules separate the body rows. A label in front of the
table's first row is padded with the rows after it to one width, so every row
of the table starts in the same column. If any column would be narrower than
both eight cells and its natural width, each body row lists its headings with
their nonempty values indented below them. Rules separate body rows. A resize
lays the table out again. Live, settled and reopened Round Output use this
same layout.

Outside terminal passages, the command-text conversion above makes displayed
runs inert before the Markdown is read, so a carriage return cannot become a line break and
a control sequence stays readable text. The terminal styles a body reads are
taken out at the same point, so none of their characters is read as Markdown,
and the bracket of an escape that stays as text opens no link.

[Healing](executable-mdx-spec.md#23-markdown-healing-remend) can take that
bracket for an unfinished link and record a link end,
`](streamdown:incomplete-link)`, after the text. In rendered output holding a
terminal escape, a recorded link end that completes no link is not drawn. One
that completes a link finishes it as usual, one in a code span or fence is text,
and the record keeps both.

Formatting changes display copies only. The selected live or retained Output,
admitted preview, evaluated reply, and saved message supply their own bodies. Retained
Output, saved messages and replies, their raw inspection and copy routes, and
every read keep that body exactly as it was supplied, link targets included.
Evaluation can make a reply differ from the source the agent wrote, and
settlement can supply computed text the preview never held; each stage is
drawn from its own body.
A cold reopen draws the retained body. Source, command stdout and stderr,
recorded feedback, title and headline
previews, an entry's work rows in the chat, the Draft and the composer keep their
own presentation; a Round's Output preview there reads only the terminal styles
above.

A body is read again only when its text changes. The selected reading and the
chat each hold the bodies their latest frame drew, so a Draft or composer edit
reads none, and a streamed delta reads the one reply it changed. A growing
preview reuses the parse of the lines it had already completed, terminal styles
included, and draws each delta in the styles its settled reply has. A body that
changes, closes or leaves the view is let go at the next frame. Command stdout
and stderr are read again only when their text grows.

## Everything on this screen was measured

Measurement and committed presentation both omit retired window controls; their
former rows become viewport capacity. Ordinary composer edits reuse stable chat
and Transcript preparation. The measured windows select their rows before
descriptions are made.

No text is clipped and none is estimated. Every width is an answer from the
engine that will draw it, asked through a probe that draws nothing, and every
break is at a grapheme boundary — a UTF-16 code unit is not a cell, and a cut
between a character and its combining mark makes two rows neither of which is a
character.

A line too long for its region is wrapped at the last word boundary that fits,
and a word longer than the region is broken at the longest grapheme that fits.
Blank lines stay rows. Copying across a visual break recovers the corresponding
logical text, including whitespace. A continuation is set in to the
column its own line was written at, so a wrapped line is still read at its own
depth; that indent is display, and no source byte or offset moves with it. The
rail and the gap after it are reserved first, from measurements rather than
character counts. A reading that shows each element's own lifecycle status, and
an inspected step or call, also reserves a status column. The column is wide
enough for every reading a badge can hold — including a cleanup wait, which says
two things at once — so an element settling cannot reflow the document beside
it.

In a completed Round or a recorded Sidekick receipt, each reading has two cells
of padding on each side. Text wraps within the remaining width and begins two
rows below its tab or heading.

<a id="source-and-output-on-the-title-row"></a>
### Source and Output in the Round pane

At 121 cells across the Round column, including its edge, Source and Output
appear side by side. This starts at 268 terminal columns with Sessions open
and 220 with it folded. The Round title spans both. Plain bold headings name
Source on the left and Output on the right. One vertical rule in `#1f2a31`
separates them. Divide the interior after the rule equally, giving Output
any extra cell.

Below 121 cells, Source starts below the Round title and Output starts on
the divider beneath Source. The body space is split about evenly. At 72×20
each reading has five body rows. The two readings and their geometry stay
when the Round settles. Drafts, questions, permission requests and individual
step readings keep the full pane. Recorded Sidekick receipts keep their own
reading controls and Round links.

Tab moves between the two readings, Shift+Tab moves back, and clicking a
reading or its heading gives it focus. The wheel scrolls only the reading
under the pointer. Resizing and folding Sessions preserve the reading's
focus and each scroll position. Both readings stay available when empty.

Source uses the formatter's indentation and XMD syntax colors, with comments
in grey. Copying recovers the admitted source and its original indentation.
In Output, a word that reaches the last usable column stays on that row. A
single space before the next word becomes the visual break and is included
when copying across it. A leading heading occupies the first document row.
A blank row separates later headings from adjacent blocks. Code keeps its
internal blank lines.

#### Breadcrumb Source inspections

An `Invocation` or `Markdown definition` opened from the breadcrumb uses
the existing Source syntax colors in each color mode. Its text uses the full
available reading width. Subtract the opening line's indentation from each
later line, stopping at the left edge. Copying recovers the authored text
and indentation. The inspection's rail stays grey during and after execution.
Angle brackets keep their ordinary Source colors. The `● running` control
returns to the active reading.

#### Running and waiting bands in Output

Each innermost active step has a full-width row at its Output position.
Containers such as `<All>`, `<Spawn>`, and `<Dir>` add no bands of their own.
A command keeps its band below its last line as it writes. A silent active
step still has a band. A band's row disappears when the step finishes.

Use the top-bar background, the cyan Sidekick spinner and step name, grey
`running`, and the step's elapsed time at the right. Advance the spinner and
time once a second. A waiting step uses a still amber question mark, its name,
and `waiting for permission` or `waiting for your answer` in amber. Shorten the name with an ellipsis
before clipping the time. Leave one blank row between the band and neighboring
text. Drop the blank rows first in a short Output panel, including at 72×20.

The Round's bottom status stays available when a band scrolls out of view.
With several running steps it shows the count, such as `2 steps`. The time
at the right is the Round's total. Bands have no focus or pointer target.
Copied text, saved output, and Sidekick feedback exclude bands.

#### Source execution indicators

Color the rail and a step's angle brackets by its own outcome. A step that
succeeded is green. A running step is cyan across its rows, with `▶` on its
first row. A failed step is red. Mark `×` on the innermost failed step.
For fenced code, color the delimiters of the opening and closing fences.
Tag names, attributes, values, and fence info strings keep their Source colors.
An unstarted step has a grey rail and ordinary Source colors. A step skipped
after failure keeps the grey rail and dim Source text. Each row follows its
innermost step. Text and comments between steps turn green once reached.
Concurrent steps each have their own running marker.

When a step inside `Try` fails, it stays red while `Catch` runs in cyan.
The skipped steps in the attempted body are dim. A successful recovery
makes `Try` and `Catch` green and keeps the inner red failure. If recovery
fails or there is none, `Try` stays red. `Finally` shows its own outcome,
and later skipped steps are dim. A handled failure whose recovery emits no
text leaves its failure mark in Source.

Settled Source keeps colors supported by the retained outcomes. A repeated
step with differing outcomes has a grey rail and ordinary Source colors.
A frozen reading uses only the outcomes its prefix holds.

The Round editor keeps each source line on one row and scrolls it sideways to
reveal the caret. Measure the outline and inset as part of the pane. Fit the
source and caret to the remaining interior width and height. The empty
placeholder occupies the first interior display row and changes neither the
source nor its caret offsets. A queued message wraps between its origin and its `X`, and its continuation rows line up
with its text: a wrapped row is the same message, never a new one, and the `X`
stays one control on its first row.

A question's own read-only preview is measured the same way, at the width its
drawer was given. A drawer row is one row, so a line left unwrapped has nowhere
to put its tail and the window has no second row to scroll to — reaching the
decisions below it is not the same as having read what they decide.

A region with no room for even one grapheme is the frame refusal that already
recovers on resize. It is never a clip: shortening somebody's source would be
this screen editing the content it exists to show.

## What is retained, and what is not

Protected input has no retained plaintext representation. Public bindings, command facts and feedback contain safe views or field receipts. Cold inspection remains passive and starts no provider or command. The feature adds no second retained output log.

Include directories configure the current command. They add no location member,
manifest or profile record; pass them again when reopening if new work needs
them. The location remains route state, and existing events retain past work.

Entry history is a file of serialized ordinary `DurableEvent`s.
[Sidekick history](#sessions-two-owners-and-which-conversation-you-are-reading)
has its own file. The histories and location reconstruct the retained work and
the route.

The execution owns the unsent Sidekick composer text in private local state.
For exact restoration and removal across exits, see [saved message draft](./sidekick.test.md#saved-message-draft).
Restoring it starts no conversation turn and appends no history record.
An explicit clear removes its snapshot
before the empty composer is shown. An acknowledged message removes the
snapshot before the provider turn starts.
Ordinary edits stay in memory until clean exit. The Round draft remains part
of the location.

Forwarded command presentation belongs to this process and the entry that
produced it. It remains available after that entry joins, but a frozen history
position shows no process-local command presentation. Cold viewing reads the
existing entry-owned exec records, including stdout, stderr and exit status;
it starts no command and reconstructs no visible output from hidden or bound
records. No additional output log is retained.

The location carries route state only: which surface, which entry and scopes,
which drawers, which history position, the draft for the next entry, which
reading is selected, which right-hand pane was being read and which saved
Sidekick chat is being read. Those members are independent — a location names a selected entry on either surface, beside a
drawer stack, a conversation filter and a frozen position, so going to Sessions
to follow a conversation and coming back returns you to the entry you left. The
Sidekick's two are independent in the same way: `view=sidekick` names it as the
reading while the surface underneath stays selected, `right=bindings` or
`right=sidekick` retains the pane, an omitted `view` selects the surface itself
and an omitted `right` means the Sidekick — so a location written before either
existed still names the view it described. `sidekick=<saved-chat-id>` is the
third, and independent of the other two and of `session`: `session` names an
actual provider conversation and filters the Sessions list, while `sidekick`
selects one saved CLI chat to read. Omitting it follows the current chat; an
explicit identifier has to name a chat this execution's readable Sidekick
history actually holds, including one whose setup was only prepared or failed
and has no provider conversation at all. An unknown identifier is refused rather
than answered with the current chat, a missing or unreadable chat history keeps
its own storage refusal, and an execution still held in the older single file
has no saved chat to select and is not upgraded by being read. It grants no
provider or execution capability: a stored location is no right to continue an
old conversation. It is encoded after every member that was canonical before it,
so a location written before it existed still comes back out spelled exactly as
it went in. A fresh ordinary REPL opens with focus in Message when the
composer is available. On the Rounds landing location, and on the Sessions
landing with an explicit `view=sidekick`, a completed successful exchange in the
active conversation gives the empty Message composer initial focus. This applies
only at startup; later redraws preserve the focused control. Use the latest
request in the active conversation to decide reopen focus. See
[completed exchange on reopen](./sidekick.test.md#completed-exchange-on-reopen) and
[reopen focus exceptions](./sidekick.test.md#reopen-focus-exceptions).
Pending recovery, an entry continuation, a saved draft and a selected entry
retain their usual focus destination. A narrow frame reveals Sidekick for the
initial Message focus. An opening dialog keeps its focus.
A location that selects a reading opens that reading. The pane shows one of
its two readings at a time. Only the visible reading contributes cells and
focus targets. Activating the Sidekick tab focuses Message when available.
Selecting the Sidekick sets both and changes nothing else; selecting Rounds
or Sessions clears the reading and selects that surface; selecting Bindings
retains the pane and puts the saved surface back. Each of those keeps the selected chat available for returning to.
When the previous frame was wide or medium and Message held keyboard focus,
the first narrow frame uses `view=sidekick`. Every other location member
retains its value. Resizing from any other focus destination keeps the
selected route. The location never carries focus, pause state, how far a
window is scrolled, form internals, rendered cells, this process's
overlay, or the Sidekick's own question form and Configure drawer, which belong to
the process that is asking. A copied location restores the chat somebody
selected and promises no row of it.

`view` and `right` use their closed location grammar: unknown, empty or
repeated values refuse before layout interpretation rather than surviving as
arbitrary strings. Document deep links extend this grammar with
`document=<encoded-path>` and optional `#L<line>` fragments on the live
`entries` surface only; see [Editing a project document](#editing-a-project-document).

### The files an entry wrote in the checkout you are standing in

Mapped File reads retain their composed values even outside checkout/session
coverage. Continuing the same unfinished entry restores an acknowledged value
without reading or rewriting the original source. Reassigning an unchanged
TARGET to another distinct, unaliased source leaves that value historical and
routes the next new read to the current source. Omitting the pair leaves the
saved read historical and routes new work to ordinary host placement. A fresh
entry reads live; there is no cache by path and history restores no missing pair.
An enclosing unrecorded ensure may execute or refuse on continuation.

A prospectively associated mapped ensure already covered by the existing recorder
restores its own acknowledged Unit or ordinary refusal under source reassignment.
Replay independently validates authored occurrence and every operand before
original binding and physical result. Unit permits current-placement children
without ensuring or proving the new folder exists; refusal permits none.
Omitting that ensure's TARGET is unsupported. This adds no ensure coverage and
no saved outcome for unacknowledged work. A separate current ensure is new authored
work, not insertion at an old slot. Legacy physical-only history remains physical;
malformed or inconsistent association refuses before live work rather than
falling back. Current paths still require provider permission, actual containment
and disclosure checks.

The closed `repl_mount_file/v1` association for a mapped read or already-covered
mapped ensure contains the independent authored occurrence, form and operands,
original binding, existing physical result and original coverage. Replay checks
the authored expectations before original physical attribution; admission and
replay both validate the original component conversion, physical fingerprint
and result. Only the engine consumes a slot; abandoned replay authorizes no
live fallback.

Canonical read/ensure calls enter the shared recorder directly. Its live
continuation collects the ordinary Files chain in the invoking scope, excludes
only its own registration, and preserves every other middleware, terminal,
Context change and resource lifetime inline. Completed replay collects none
of that chain. Raw calls use the same recording body and validators, and an
uncertain append establishes no saved value or Unit.

Start the REPL inside a Git checkout and an entry's file work is retained too,
under the ordinary physical records. The prospective mapped class above uses its
closed association record. The physical records keep a self-closing `<File path="…" as="…" />` text read; a paired
`<File path="…">…</File>` write, after its content has expanded; a self-closing
`<File.Delete path="…" />`; a self-closing `<File.Copy from="…" to="…" />`; and the directory a paired `<Dir path="…">…</Dir>`
ensures, before its content is entered. `<File.Patch>` uses the same read and
write records. Its write request includes the expected source from the read.
An acknowledged write restores its outcome even if the file has since changed.
If only the read was acknowledged, the live write checks its expected source
against the current target before replacing it. The reads, writes and deletions an
admitted `<Evaluate>` fragment performs are kept on the same terms, because a
fragment's operations go to the same document filesystem an authored one does.

A copy uses the physical record even when its working directory came from a
mount. Each entry numbers received copy calls from zero within each durable
coroutine, counting uncovered, refused and synthetic calls. The copy record
and name carry this ordinal. Its fingerprint binds the ordinal, the received
working directory and both ordered operands. Admission requires strictly
increasing nonnegative safe integer ordinals per coroutine and accepts gaps.
A copy record requires an ordinal.

After restoring any pending ambient selection, an equal ordinal offers the
current fingerprint to the durable matcher before live work. A changed operand
at that occurrence diverges, including when the new destination is uncovered.
A lower retained ordinal fails before live work. A higher ordinal stays
pending while the current call takes the live path. Acknowledged Unit and
ordinary refusals restore before Files composition or target observations.

The host routes each live delegation by its effective resolved operands after
authorization and containment. The destination's resolved parent and final
entry determine coverage. Both managed operand slots are acquired before the
copy. Owned-root coverage takes no slot.
A covered dispatch cannot insert an outcome ahead of retained history.
The outer recorder publishes the final composed answer after settlement when
at least one dispatch reached covered storage. Uncovered and purely synthetic
calls have no copy result. If native copy completed before an unacknowledged append,
a continuation attempts the operation live. An occupied destination then
produces an ordinary refusal with its bytes intact.

What that buys is the one thing experimentation needs: leave an entry at a
question, come back to the printed location, and the work it already did is not
done again. The question is offered again, and the write after it happens for
the first time when you answer.

Every existing restoration branch precedes current policy, canonicalization,
discovery and holds. A genuinely new absolute directory request checks write
and absolute before `targetOf`, managed ownership, live selection, holds and
workspace canonicalization. Early refusal discovers no coverage and appends no
new file-operation record; normal enclosing failure recording remains. Permitted
work uses the complete composed chain and the terminal independently checks
the final transformed request. Retained keys, associations and prefix bytes
are unchanged.

A completed operation answers from what it produced, and reads nothing. So a
file somebody else changed in the meantime stays changed, a file somebody
deleted stays deleted, and a checkout you have since moved or removed does not
stop the entry continuing — only a *new* operation needs the checkout to be
there, and it fails or succeeds exactly as it would have the first time. The
honest cost of that is one window: work can happen and its outcome can fail to
be recorded, and a continuation then does that one operation again. Work that
*was* recorded before you left is answered from the record, so an edit somebody
made in the meantime survives the continuation untouched.

A retained read is the same rule, which is worth saying plainly because its
answer is a value you can see. The binding a completed read produced is the text
it read when it ran: a question showing that binding still shows it after the
file has changed, because nothing re-reads the file to answer an operation that
is already done. Type a *new* entry that reads the same path and it reads what
is there now. What is retained is each operation, not a value the session
remembers for a path.

Except for selected mapped reads, any of the four anywhere else — beside the document, in a temporary directory,
in any directory outside the selected checkouts and the marked entry's owned
workspace — is ordinary file work, is retained by nothing here, and happens again
if the entry is continued. A marked workspace entry retains the same four
operations in its workspace, including an ensure of the root, through existing
local-operation records and without a slot. Checkout routing and slots take
precedence where they apply. Completed workspace operations restore before live
resolution or I/O, just as checkout operations do. Searches and temporary directories are ordinary throughout, wherever
they point. The lexical path rules and the permission a `<File>` already answers
to are unchanged, and they are not checkout validation: a path this run may not
read or write is refused the same way it is anywhere else.

Sidekick entries additionally retain those same four file operations inside
the host-captured project, assets and components roots, including an ensure of
a root itself, through the shared local-operation records. This portable
coverage needs no Git provider and grants no additional file authority beyond
[Project and session file contexts](#project-and-session-file-contexts).

For new work, the most specific managed placement routes first, then the
captured ambient checkout, then owned-root coverage when neither checkout
covers the target. Live root and target use the same canonical path basis;
restored operations perform no canonicalization and answer before current live
permission or root checks. Work covered only by owned roots takes no slot.
Glob and path checks remain unrecorded; no filesystem/journal transaction or
file snapshot is promised.

Entries share a checkout the way two shells do. A second entry — in this
process or another — may read, write, delete and make directories in a checkout
another entry is changing, and neither waits for the other or is refused
because of it. XMD takes no lock on the repository: native Git run by
concurrent entries meets only Git's own locks, and two entries writing one file
race as two editors would. A completed operation of any kind takes nothing at
all.

Starting outside a checkout without an owned workspace retains none of this: the
entry performs ordinary file work, exactly as it would anywhere else, and never
looks for a repository twice. Selecting a Repository is a separate matter and
works from anywhere, which is the next section.

Managed-slot contention refuses before selection recording begins. The first
new file operation in a restored placement, including a read, reacquires its
slot without rerunning the selector or inspecting the checkout; reacquisition
contention is fatal stale state, not that operation's saved result.

### The repositories and worktrees an entry selected

An entry may also work in a checkout it asks for rather than the one you are
standing in:

```xmd
<Repository name="project" url="/absolute/path/to/remote.git">
  <Worktree name="experiment" branch="experiment" as="worktree" />
  <Dir path={worktree}>
    <File path="note.md">first</File>
    <File path="note.md" as="held" />
    <Elicit as="answer">
      Recorded value: {held}

      <Form.Select1 name="next" label="Next step" required>
        <Form.Item label="Continue" value="continue" />
      </Form.Select1>
    </Elicit>
    <File path="after.md">continued</File>
  </Dir>
</Repository>
```

`<Repository name=".." url={..}>` selects a persistent checkout beneath
the configured host managed root for new entries, creating it the first time and reusing
it afterwards. The returned checkout path is absolute on this host. For a checkout
inside the launch project, derive its project-relative address from the returned
path; a later File read needs no acquisition. An outside checkout is unavailable
to Sidekick File work even with absolute opt-in. Authenticated Git reads retain
their separate owner and lexical Repository/Worktree selection.

`base` names the requested creation base, not a promise about current HEAD.
If a compatible owned checkout advances from creation base A to B, a fresh
same-base selection reuses B and preserves tracked edits, index and untracked
files. Inspect current HEAD separately when reporting the revision. An occupied
unowned destination, incompatible origin or different creation base refuses
without replacing files or resetting work. Placement grants no extra permission.

`<Worktree name=".." branch={..}>` selects a linked checkout of the Repository
in scope, or — written outside one, in a directory inside a Git checkout — of
the repository that directory is in. Written outside one with no checkout
around you, it refuses with the same actionable sentence it has always had: run
from inside a checkout, or write a `<Repository>` around it. Both forms behave
as they do anywhere else: paired, they scope their content and the working
directory; self-closing, they render nothing and return the checkout path, which
a sibling `<Dir>` may then render at. Who creates, reuses or refuses a managed
checkout, and in what words, is unchanged — it is the same selection an ordinary
`xmd run` performs.

What is new is that the selection is retained. Leave the entry at the question
above and come back to the printed location: the Repository and the Worktree
answer from what they recorded. No checkout is cloned, no `worktree add` runs, no
sidecar is read, no credential is opened and no lock is taken to answer them.
The file work inside them answers from its own records exactly as the ambient
section describes, and the write after the question happens for the first time
when you answer.

The routing record contains the canonical managed root, checkout root, common
Git directory, credential-free repository identity, display name and owner
checkout. A root-level Worktree records its ambient Repository owner as its
own answer. No origin, publication evidence, object source, Git session,
authentication, lock or opaque selection identifier is retained.

Historical validation uses pure slot arithmetic against the root the record
itself carries and holds the result to its request; it never recanonicalizes
that root against today's disk. The entry passively registers the placement
privately and mints a fresh selection for this execution. Native operations
authenticate that selection against the entry's private membership rather than
trusting an editable Repository Context.

A completed selection says where the entry was working. It is not a claim that
the checkout is still there. Remove it between leaving and coming back and the
entry still continues — the selection answers, the completed reads and writes
answer, and nothing is recreated or repaired to make that true. Only *new* work
meets today's filesystem: a new read of a file that is not there fails exactly as
it would have the first time, and a new `<Dir>` creates the directory it names,
because `<Dir>` creates directories and is not checkout validation. A new entry
selecting the same Repository selects it afresh, which is an ordinary reuse of
whatever is on disk.

One hold answers one question. One entry at a time *owns* a managed checkout: a
second entry asking for the same Repository or Worktree is refused immediately,
naming the checkout, and may have it once the first entry has been torn down.
Nothing holds the repository itself. A new `<Worktree>` writes linked-checkout
administration every checkout of that repository shares, and meets only Git's
own locks there, as any other Git command would. The hold is not taken to
answer a completed selection or a completed file operation, and a read takes
the same ownership a write does.

Clone authentication and per-selection native children are torn down and
joined before placement acknowledgement, path binding or body expansion.
Cleanup failure is fatal and publishes no successful selection. Native
selection that finished without acknowledgement runs live on continuation
under the ordinary strict partial-creation adoption policy; an acknowledged
placement never re-enters that path. Publication failure follows the language
spec's persistence fence, without a success result or compensating Close.

Publication and pull-request work follow their retained contracts below. The sections after this one say what else an entry retains: the
Git work it did in these checkouts, and the issues it filed and read, which need
no checkout at all.

### The repository a directory is in

A Git element written inside a lexical `<Repository>` or `<Worktree>` acts on
that selection. Written outside one, it acts on the Git checkout its own working
directory is in. At the top of an entry that is the checkout you started the
REPL in. Inside a `<Dir>` or `<TempDir>` it is whichever checkout that directory
belongs to:

```xmd
<Dir path="vendor/tool">
  <Git.Files limit={5} as="files" />
  <Git.Push />
</Dir>
```

When `vendor/tool` is a repository of its own inside your checkout, both
elements act on it: the files it tracks, the branch it is on and its origin.
Outside the `<Dir>` they act on your checkout, as before. The same rule applies
to every Git element and to a root-level `<Worktree>`, whose owner is the
repository its directory is in.

Git decides which checkout a directory is in. The innermost checkout wins, so a
repository nested inside another is its own repository. A linked worktree
belongs to the repository it was added to, and Git operations act on the
worktree. A directory in no checkout refuses with the sentence a root-level
element has always used: run from inside a checkout, or write a `<Repository>`
around it.

When that checkout is exactly one this entry selected — a managed Repository, or a
Worktree of any repository — the element acts on that selection, under its name
and with the ownership the selection takes. Any other checkout is treated as you
found it, the way the checkout you started in is: it takes no hold, entries share
it the way two shells do, and a publication sends its branch to that checkout's
own recorded origin. That origin passes the ordinary locator rules. A relative
path such as `../origin.git` is not a usable origin, so `<Git.Push />` refuses
before any request is written or any credential is read.

Finding the checkout asks Git local questions only: where the checkout is, its
object format and HEAD, and the origin it records. Nothing contacts a remote,
opens a credential or writes anything, and hooks, filesystem monitors and
repository credential helpers stay disabled. Finding it grants nothing. The
working directory got there under the entry's File policy, so a Git element
reaches no directory the entry could not already work in.

Each element's answer is recorded with the canonical directory it was found
from. Continue an interrupted entry and a completed answer is restored without
running Git. A continuation that reaches the same position from a different
directory is a different request: the saved answer does not describe it, and
the continuation stops as stale history rather than acting on another checkout.
A `<TempDir>` is a new directory on every execution, so a continuation that
reaches Git work recorded inside one stops there.

Three things stay with the checkout you started in. Which file work is retained
is unchanged ([The files an entry wrote in the checkout you are standing in](#the-files-an-entry-wrote-in-the-checkout-you-are-standing-in)).
Who a commit is by is still read from your own Git, so a nested repository's own
`user.name` does not change it. Invocation-relative options still resolve from
the launch project.

A lexical `<Repository>` still wins everywhere inside it,
including in a directory that holds a nested repository of its own.

### Staging, switching and committing in an entry

Inside a Git checkout with a commit in it, type this:

```xmd
<File path="note.md">first</File>
<Git.Commit message="Record experiment" as="commit">
  <Git.Add paths="note.md" />
</Git.Commit>
<Elicit as="answer">
Recorded commit: {commit}

<Form.Select1 name="next" label="Next step" required>
  <Form.Item label="Continue" value="continue" />
</Form.Select1>
</Elicit>
<File path="after.md">continued</File>
```

The staging child finishes before the commit starts. The commit writes the
current index — nothing is staged for it and nothing is amended — and `commit`
binds its full object id. Leave at the question, change the file, stage
something else and make a commit of your own from a shell, then come back to the
printed location. The question still shows the object id the entry recorded.
Nothing ran again: not the write, not the staging, not the commit, and not a
single `git` command. Your file, your index and your HEAD are exactly as you left
them. Answering performs the write after the question for the first time.

That saved id describes the earlier commit. It is not today's HEAD, and nothing
re-resolves it. A *new* entry that stages and commits commits what the checkout
holds now.

Retention is installed at the ordinary Git implementation slot. Upstream
middleware may answer, refuse, or transform and delegate; the request received
at that slot is the one recorded. A wholly substituted answer retains nothing.
Each reached call has exactly one durable operation and no outer envelope.

The same body works inside a lexical `<Repository>` and inside a selected
`<Worktree>`, including a self-closing Worktree's captured path entered through
`<Dir>` while the enclosing Repository stays the owner. A new `<Git.Switch>`
uses the ordinary rules: named branches only; an existing branch ignores a
creation-only base; a missing branch starts at the base you supplied or at live
HEAD; Git refuses a branch another checkout of the same repository holds, and
refuses changes it would overwrite. A completed Switch restores its result
without switching anything back.

A refusal you asked for is retained as a refusal. Repair the checkout after it
was acknowledged and that historical answer stays a refusal — a *new* invocation
can succeed. `<Git.Add>` is not all-or-none: a pathspec naming an ignored path
stages what Git already matched and then refuses, and nothing here undoes that.
`<Git.Commit>` refuses an index that already matches HEAD rather than making an
empty commit, and refuses when this host cannot say who the commit would be by —
the message names the two commands that fix it, and no other identity is
substituted for yours. That refusal reaches Commit alone.

Who the commit is by is read from your own Git once per entry, and only when a
commit really runs. An entry that commits nothing, and a reopened entry whose
commit is already recorded, ask nothing about who you are. Hooks, signing,
filesystem monitors and repository credential helpers stay disabled.

The local-Git result records the selected checkout, branch, commit, HEAD tree
and index tree before and after the operation. Operation-specific evidence is
Add's ordered pathspecs; Switch's requested and resolved branch and base; or
Commit's message digest and byte length, parent, tree, commit and second. The
raw message is not retained a second time. Records contain no file list,
checkout contents, Git output or credential.

What an entry writes down, it can read back. A result this build cannot parse,
or one that does not describe the operation it stands at, ends the entry before
anything is recorded rather than becoming a saved answer no continuation can
use.

The received invocation is captured once before the first suspension.
Per-call native children finish and close before the result is validated
against the request and entry registrations and before acknowledgement. A
cancellation joins those children before the entry settles.

Native completion and acknowledgement are different moments, and the gap is
real. Interrupt an entry after the commit object exists and before its result is
written down, and the journal holds no completion: the commit is in your
repository, and a continuation runs that `<Git.Commit>` live. It may then refuse
`empty-index`, because the earlier attempt already consumed the index. Nothing
adopts the commit that was made, predicts an id or rolls anything back.

The first new Git operation inside a restored placement takes that placement's
ownership of the managed checkout and keeps it until the entry is torn down. A
completed Git operation takes none. A no-op Add, a same-branch Switch and a
Commit that will refuse take it too: whether `git` will change anything is not
predicted.

### Reading the repository an entry is standing in

Inside the same checkout, type this:

```xmd
<Git.Files prefix="src/" limit={5} as="files" />
<Git.Changes compare="unstaged" as="changes" />
<Git.Diff compare="unstaged" limit={4096} as="diff" />
<Git.File commit="HEAD~1" path="src/expand.ts" as="before" />
<Git.Commit ref="HEAD" verify={true} yq='pick(["sha", "git_verify_commit_result"])' as="head" />
<Json value={files.paths} />
```

Five reads and nothing changed. `<Git.Files>` lists the tracked paths the index
holds, relative to the repository root, excluding untracked files and the
contents of any checkout nested beside them. `<Git.Changes>` reports each
changed path with Git's own letter for what happened to it, for the index
against the working tree, HEAD against the index, or two commits you name
directly. `<Git.Diff>` answers the same comparison as patch text. `<Git.File>`
answers the text one commit holds at one path — the commit's bytes, not the
working copy, so it still answers after you have edited the file. `<Git.Commit
ref>` answers one commit's stored metadata, and with `verify={true}` the receipt
of this checkout's own `git verify-commit`. Reopen the entry and the saved page
answers with the same receipt, running neither Git nor the verifier, even after
HEAD or the trust configuration changed.

A page is bounded: 100 records, or 4096 characters of text, unless you ask for
more. Ask for more and you get more; nothing caps it beyond what a number can
represent. When something remains, `next` holds the complete arguments of the
read that continues it, so a later entry follows it by passing the value back:

```xmd
<Git.Files prefix={files.next.prefix} limit={files.next.limit} cursor={files.next.cursor} as="more" />
```

Follow one after the answer has changed and the read refuses rather than
stitching two repositories together: *The Git observation changed. Restart
`<Git.Files>` without cursor.* A change elsewhere that does not alter this
answer needs no restart, and raising `limit` between pages is safe — a limit is
how much of an answer to return, not which answer it is. `<Git.File>` carries
its resolved commit in `next`, so moving the branch under it changes nothing
about the file you are reading.

Leave an entry at a question after these reads, change every file behind it, and
come back. The saved pages answer again: the same paths, the same statuses, the
same patch window, the same commit — and not a single `git` command. The entry
after it inherits those bound values and can render members of them without
reading anything. Reads after the question run for the first time, against the
repository as it is now. Delete the checkout outright and the saved pages still
answer; reading one consults nothing.

A refusal you asked for is retained as a refusal, exactly as a transition's is.
A revision that names no commit, a path the commit does not hold, a directory or
a nested checkout's recorded commit where a file was asked for, and a file that
is not text each say which it was and what to write instead. A directory is a
directory under either spelling: `src` and `src/` both refuse, and neither
answers with something found inside it. None of them quotes
anything Git printed.

Across entries nothing waits: another entry committing in the same checkout
does not wait for a read, and a read does not wait for it. Inside *one* entry
it is the other way round, and deliberately: one read runs several Git commands against one private
index copy, so that entry's own `<Git.Add>`, `<Git.Switch>` or `<Git.Commit>`
waits for the read to finish and be written down before it runs. Nothing moves
under a sequence already in progress. The first new read inside a restored
managed placement takes that placement's ownership and nothing else; a completed
read takes neither. Hooks, signing, filesystem monitors, external diff programs,
text conversion, content filters and repository credential helpers stay
disabled, and no read reaches a remote — a missing object refuses instead.

### The branch an entry published

Inside a lexical `<Repository>` — or a `<Worktree>` of one, including a
self-closing Worktree's captured path entered through `<Dir>` — type this:

```xmd
<Repository name="project" url="/absolute/path/to/remote.git">
  <Git.Switch branch="review/push" />
  <File path="notes.md">Ready for review.</File>
  <Git.Add paths="notes.md" />
  <Git.Commit message="Prepare notes" as="commit" />
  <Git.Push />
  <Elicit as="answer">
    The branch containing {commit} was published. Continue?

    <Form.Select1 name="next" label="Next step" required>
      <Form.Item label="Continue" value="continue" />
    </Form.Select1>
  </Elicit>
  <File path="after.md">Continued.</File>
</Repository>
```

`<Git.Push />` takes no props and no content, renders nothing and binds nothing.
It publishes the branch the selected checkout is on to that Repository's origin,
without forcing and without changing upstream tracking.

Leave at the question, make another commit on that branch from a shell, then come
back to the printed location. The branch on the remote still holds the commit
the entry published, nothing was pushed a second time, and no `git` ran at all.
Answering performs the write after the question for the first time. A *new*
`<Git.Push />` after that publishes what the checkout holds now, which is what
makes this retention rather than a cache.

What is written down before anything is contacted is the *request*: the branch,
the commit, the destination ref and the origin this publication asked for. So an
entry interrupted between asking and hearing back publishes that same request
when you continue it — the commit it named, not today's HEAD — and an entry whose
push the remote accepted and whose result was never written down adopts that
completion rather than repeating it. One publication happens, not two.

The decisions are the ones publication has everywhere else. A destination that
does not exist yet, and one holding a commit this branch already contains, are
published once with an exact non-force refspec. A destination already holding
this exact commit is adopted and nothing is pushed. A destination holding work
this branch does not contain is a conflict: nothing is published, nothing is
forced and nothing is fetched. Permanent ambiguity and a host that could not
answer are their own refusals, and an acknowledged refusal replays as itself
rather than being retried for you.

A detached HEAD refuses before anything is contacted, because a commit is not
somewhere to publish it. A checkout that records no usable origin refuses on the
same terms. Neither writes a request down, and neither reads a credential.

Your checkout's own configuration cannot redirect a publication: the transport
runs in a repository this run created, reading your objects through a read-only
door, so a `pushurl`, a URL rewrite, a `pre-push` hook or a credential helper
written into the checkout reaches nothing. The commit a saved request named has
to still be readable — a missing object refuses rather than being fetched — and a
moved branch or HEAD alone refuses nothing.

A publication takes ownership of the managed checkout it reads from, and
nothing else. Another entry committing in that repository does not stop
it; another entry holding the checkout does, before a request exists.

### The pull request an entry opened, and the feedback it read

Write the rest of the common path beside that publication:

```xmd
<Git.Push />
<PullRequest title="Prepare the release" as="pullRequest">Ready for review.</PullRequest>
<PullRequest.Reviews url={pullRequest.url} as="reviews" />
<PullRequest.Comments url={pullRequest.url} as="comments" />
<PullRequest.Checks url={pullRequest.url} as="checks" />
```

`<PullRequest>` opens a pull request for the branch this entry published, or
brings the one you numbered up to date, and binds its number, URL, state and
head and base commits. It publishes nothing itself: what admits it is this
entry's own last acknowledged `<Git.Push />` of that branch, from this checkout,
at this commit. A publication by another entry, by another checkout, or one a
handler answered without reaching the Git host authorizes nothing, and neither
does a failed or still-pending one. A refusal happens before a request is
written down, before a credential is read and before anything is contacted.

The three reads name a pull request by URL and need no Repository and no working
directory at all. Each binds its own array, and each is its own retained
snapshot: reviews are not comments, and a partial answer binds nothing.

Leave at a question after all four and come back to the printed location. The
pull request answers with the number and URL it was opened under, and each read
answers with the array it saw — no second pull request is opened, no collection
is asked for again, and no `git` runs. What you get back is what this entry
acknowledged, even if somebody has reviewed it since.

An entry interrupted between asking for a pull request and hearing back opens
*that* request when you continue it: the title, the verbatim body, the draft
state, the base and the original head commit it named, however far the checkout
has moved. One pull request is opened, not two, and one whose creation the
service accepted but whose result was never written down is adopted rather than
repeated.

A read written *after* the question is new work, so it reaches the service and
answers with the feedback that is there now. That is the difference between
reopening an entry and writing a fresh read in it.

Which pull requests you may read is the operator's to state, beside the
credential, rather than the document's. A URL outside what this host authorized
refuses — including on reopening, so permission withdrawn while you were away is
withdrawn for the continuation too.

### Reading and watching GitHub project items

Read the ready issues in a project or wait for work to become available.
Use `watch` only in a REPL entry.

```xmd
<Project.Items url="https://github.com/orgs/acme/projects/7" query="is:issue is:open status:Ready no:assignee" watch as="availableWork" />
```

Use a GitHub organization or user project URL that your credential can read.
The entry checks immediately and waits after a complete empty observation.
The binding reports a match, timeout, or read error. Omit `watch` for an array
of the items visible now.
Draft **Stop** cancels the pending read or wait. Reopening an acknowledged
result restores that observation without a GitHub read.
See the [project items contract](git-spec.md#52-github-project-items).

### Watching a pull request's checks

Wait for CI in the same entry that needs the answer:

```xmd
<PullRequest.Checks url={pullRequest.url} watch as="checkResult" />
<Json value={checkResult} />
```

The entry watches the pinned head until the checks settle, the head changes,
or the entry is stopped. A terminal read error ends the watch early. Supply
`timeoutSeconds` to set a deadline. The
[watch contract](git-spec.md#44-watching-checks) defines the
`{ outcome, reason?, headSha, checks }` result. While it waits, **Output** shows the short head and how many
checks passed, failed and are pending, and says when a read is being retried.
Those lines are live only: the entry's output is what the document renders once
the watch settles.

Draft **Stop** interrupts the entry: the request in flight is aborted, its
session closes, and no result is bound. Sidekick **Stop** ends the Send and
leaves an admitted entry watching; a Send that submitted it waits for its
receipt. Reopening an unfinished entry continues the watch with the
head it pinned and the original deadline if one was supplied. Reopening a completed one restores its result
without asking GitHub anything. The Sidekick reads this as `<Guide.CI />`.

### The issue an entry filed, and the one it read

In a REPL started in a checkout of a GitHub repository, file an issue there by
writing it:

```markdown
<Issue title="The REPL loses a pasted newline" as="filed">
  Pasting two lines into the draft submits the first one.
</Issue>
<Issue url={filed.url} as="found" />

Filed {found.url}, titled {found.title}.
```

`<Issue title=…>…</Issue>` files one issue, using its expanded content as the
description, and binds `{ url }`. An entry you typed and one the Sidekick
submitted choose the tracker in the same way:

1. An enclosing `<IssueTracker>` decides. One that names no usable tracker
   refuses; it is not replaced by a default.
2. Otherwise the filing goes to the repository a Git element in the same place
   would act on: the lexical `<Repository>` or `<Worktree>`, or the checkout the
   element's [directory is in](#the-repository-a-directory-is-in). At the top of
   an entry that is the checkout you started the REPL in. Its tracker is the
   GitHub repository its origin names on `github.com`.
3. When there is no such repository, or its origin names no GitHub repository,
   the element refuses and asks for `<IssueTracker url="…">` around it. No
   other checkout is tried and no tracker is contacted.

To file somewhere else, name the tracker:

```markdown
<IssueTracker url="https://github.com/octo/other">
  <Issue title="Document the paste rules">The guide does not mention them.</Issue>
</IssueTracker>
```

A GitHub Enterprise repository needs an `<IssueTracker>` with
`provider="github"`, because its origin does not say which service it is.

Finding the default asks the checkout local Git questions only. It takes no lock,
makes no managed root, reads no credential and grants nothing: the provider and
its permissions apply to a default tracker as they do to a written one. A filing
inside an `<IssueTracker>` and every read look for no checkout, so both work
wherever you started the REPL. Other hosts have no default. A filing under
`xmd run` or in a retaining run needs its `<IssueTracker>`.

`<Issue url=… />` reads one and binds the fields every tracker has: the URL, the
title, the description, the tags and the assignee. Both are the ordinary
components the language already documents, and a REPL entry writes them exactly
as any other document does.

What is new is that both are retained. Leave the entry at a question and come
back to the printed location: the filed issue answers with the URL it was filed
under and the read answers with the snapshot it saw. No tracker is asked again,
no configuration is read and no credential is opened to answer either of them —
and the read still says what it said even if somebody has edited the issue since.

An issue lives at a service rather than in your checkout, so the interrupted
case is the one that matters. An entry whose upsert was accepted by the tracker
and interrupted before this end could write it down retains nothing: continue it
and the same attempt is made again, under the same key it used the first time.
The tracker recognizes that key as its own mark and answers with the issue that
is already there. One issue is filed, not two. A read has no key and reconciles
nothing — an interrupted one is simply made again, which is what a second
observation of a live object is.

The key names the tracker, so a default tracker is written down before the
filing is asked for. Continue the entry after the checkout's origin has changed,
or after the checkout is gone, and the filing goes to the tracker it was given
the first time, under the same key. Finding no tracker is written down too: a
filing that was refused stays refused on continuation, even if the checkout has
an origin by then. A new filing looks again. The record holds the tracker's URL
and never the origin it came from. A saved destination this host cannot read, or
one another entry wrote, stops the continuation before anything is filed.

With the Git Plugin active on a host that supplies the GitHub issue provider,
REPL reads the supplied issue URL and files in the selected tracker.
Both work from an empty directory or a Git checkout. REPL uses the caller's
GitHub authentication and needs no repository allowlist.

When the host supplies the GitHub adapter, the Git Plugin declares
`--github-base-url` and holds its parsed value in the command scope. The API
base URL comes from a nonempty `XMD_REPL_GITHUB_BASE_URL`, then
`xmd repl --github-base-url`, then `https://api.github.com`. A GitHub Enterprise
API base can serve issue URLs written with `github.com`. The ordinary provider
rules for URL matching, authentication and operation permissions apply.

On Deno, Bun and in the compiled binary, the same Git Plugin API base and
authentication apply to self-closing `<PullRequest />`, `<PullRequest.Reviews>`,
`<PullRequest.Comments>` and `<PullRequest.Checks>`. These reads accept any
repository the credential can read through that API. They work without a
checkout or `XMD_WORKFLOW_GITHUB_PULL_REQUESTS`. An Enterprise PR URL names
`provider="github"` explicitly. A paired `<PullRequest>` uses the publication
configuration and requires matching Push evidence from the entry.

On the same hosts, `<GitHub.Search>` uses this REPL API base and the caller's
GitHub authentication. It ignores `XMD_WORKFLOW_GITHUB_PULL_REQUESTS`,
including any endpoint or repository list set there. A search requires an
authenticated Repository selection with a GitHub origin. That selection
supplies the repository for the query at the chosen API base. The
[repository search contract](git-spec.md#51-github-repository-search)
owns query scoping, response validation and replay. `<GitHub.Actions.Runs>` and
`<GitHub.Actions.Runs.Get>` follow the same REPL policy, and the
[workflow-run contract](git-spec.md#54-github-actions-workflow-runs) owns their
props, results and replay.

## What the head says the execution is doing

One reading at a time, in one precedence, each a fact about retained records and
about work this process actually owns. [The row above the Round's
actions](#what-the-screen-says-the-execution-is-doing) says it, and says nothing
when nothing is retained and nothing owned, or when no work is owned and the
latest Round has an outcome.

| | the row says | when |
| --- | --- | --- |
| 1 | `settling` | an outcome is retained and the Round's work is still coming down |
| 2 | `Paused` | no outcome, and the controller is paused |
| 3 | `Pausing…` | no outcome, and it is pausing |
| 4 | what the Round is doing | work this process owns, and none of the above |
| 5 | `unfinished · no successor can start` | no owned work, and the latest Round has no outcome |

Owned work means every resource the entry acquired is still standing — its
outer Agent attachment and its consumers included. A body that returned and a
root Close that was recorded are both earlier than that, so neither of them
says an entry has finished; `settling` is the window between them, and it is
the one a reader watching a run end is actually in. A retained success, a
failure and a cancellation all clear the row: which of them it was belongs to the
timeline and the reading. An entry with no outcome and
nothing holding it is `unfinished` — stopped, never an inferred pause.

Pausing stops expansion, not work that has already started elsewhere. A head
that changes while nothing is appended publishes through the wake the session
and the controller already send. The row draws a new frame each second for as long
as it shows a time, a paused Round's included.

## Back and Forward in the REPL

**←** and **→** in the workspace top bar go back and
forward through the destinations shown since opening the screen. Each action is
inactive when there is no destination in that direction. **Alt+Left** and
**Alt+Right** invoke the same actions when the terminal reports an Alt-modified
arrow, including while a text field has focus. An open confirmation keeps
ownership of its own input.

Showing a document, a Round, its Source or Output, a nested step, an earlier
position, a receipt, a filtered session or a saved chat records a destination.
A Sidekick action that brings a document into the visible Round pane records
the same destination as opening it directly. Local return controls retain
their own behavior and record the destination they show. Navigating somewhere
new after going back replaces the available forward steps.

Moving the caret updates the line for the current document destination.
Editing a Round draft preserves that draft across navigation. Scrolling,
selecting text, changing focus, pausing and opening or closing a menu add no
destination. The list is local to the open screen and starts empty on reopen.

When the destination names the document still held by the editor, reveal its
current text, caret, selection and undo history. When it names a closed
document, open it from disk at the recorded line. When switching files asks
`Save changes?`, adopt the destination only after the requested file opens. Cancelling or failing to
open leaves the prior destination and the available steps in place. A failure
shows its reason. Navigation leaves running work and queued input with their
owners.

## History is immutable; the present is explicit

A view frozen at a history position shows what the file held at that position and
nothing else: exactly the entries admitted by then, each with the outcome it had
reached by then. It fills nothing from the live head: no live output, no waiting
question, no pause capability, and it cannot open the question this process is
asking. What it does not freeze is the draft, which is the next entry's and
belongs to no position — it stays editable beneath the selected Round, and
the newest number brings it back to the head with the current Rounds. Choosing a position from before the selected
entry was admitted clears that entry and the scopes beneath it rather than
guessing another, and keeps the draft, the surface, the conversation filter and
the position itself. Focusing a Round's Source or Output, choosing a
Round from its Sessions or Transcript divider, inspecting a recorded turn,
opening that turn's Round Output and going Back keep the position too. Before the root closes, output this process has produced but the file has
not recorded appears as an explicit overlay; once the durable close exists, the
recorded output replaces it.

## Submit one complete program to a live child

Run a program in the exact child whose `sessionId` the owning parent returned:

```sh
xmd repl submit --attach "$sessionId" - <<'XMD'
---
returns:
  type: object
  properties: {status: {type: string}}
  required: [status]
  additionalProperties: false
---
<AssertEquals actual={2 + 2} expected={4} />
<Return value={{status: "hold"}} />
XMD
```

Interruption handling has its subscription and receiver ready before input or
socket acquisition can block. Before remote interaction it cancels and joins
local acquisition; after interaction begins it keeps the exact interaction's
reader and connection observed through Stop settlement.

The command reads stdin successfully to EOF before beginning a source transfer.
The child collects the complete program before reserving its shared entry/test
slot. It submits exactly once, using the child's captured ordinary entry profile,
permissions and project working directory. Draft, Message and human takeover
stay as they are. A busy slot refuses immediately once the source is collected;
it queues no entry. Complete empty input follows ordinary entry validation.
There is no total source-size limit. Private source parts fit both the 64-KiB
UTF-8 text bound and the encoded 1-MiB frame bound. One part waits for collector
consumption before the next credit; a closing part's text precedes its normal
stream completion. Failed input, cancellation and EOF before that completion
admit no prefix.

Stdout contains JSON lines. Every admitted reference has exactly
`{sessionId, execution, entry}`, where `entry` is its admission-order key such as
`entry-1`:

- `admitted`: `{kind:"admitted", submission}` precedes progress.
- `progress`: `{kind:"progress", submission, head, output, waiting}` describes
  intermediate work. `head` is `live`, `pausing`, `paused` or `settling`.
  `output:{text,offset,length}` holds the latest at most 4096 Unicode code
  points of disclosed rendered output, its absolute offset and full observed
  length. `waiting:{questions,permissions}` counts only that entry's waits.
  Buffered Output may remain empty while questions or permission requests wait.
  Slow observations coalesce and cannot block the entry.
- `finished`: `{kind:"finished", submission, joined:true, outcome, result,
  error, journal}` follows the exact entry's join, output consumption and owned
  cleanup. `outcome` is `completed`, `failed` or `interrupted`. A successful
  result is `{value:Json}`, including `{value:null}`; otherwise it is `null`.
  A failure supplies disclosed `{name,message}` in `error`; otherwise error is
  `null`. The separate `journal` fact is `completed`, `failed`, `cancelled`,
  `unfinished` or `unavailable`.
- `unavailable`: `{kind:"unavailable", submission, reason}` says complete
  joined evidence could not be delivered. It carries the known reference, or
  `null` when admission acknowledgement never arrived. An oversized final result
  becomes this small record, with its known reference and no truncated result.

The example finishes with `outcome:"completed"`,
`result:{value:{status:"hold"}}`, `error:null` and `journal:"completed"`.
The workflow value `hold` does not change the execution outcome. A refusal admits
nothing, writes its reason to stderr and exits 1. Losing acknowledgement is
unavailable evidence, never proof of refusal and never permission to resend.

The first Ctrl-C cancels and joins input/startup before admission; its finished
record has `submission`, `result`, `error` and `journal` all `null`. After
admission it requests Entry Stop for the retained exact handle, joins that Stop
and cleanup, and leaves the child available. Repeated signals join the same
request. Natural completion can win; a late control refuses without reaching a
successor or replacing the completed result. Actual Stop-publication and cleanup
failures retain their existing precedence. Connection loss stops observation
and leaves an admitted entry with its session.

Status is assigned after command cleanup: 0 for joined completion, 1 for refusal
or a known execution/Stop/cleanup failure, 130 for proved requested interruption,
and 2 for unavailable final evidence or payload. A known canonical failure keeps
status 1 if delivery then fails. Progress and journal status never replace the
joined outcome. Unknown, ended and mismatched child references refuse without
starting a replacement; prepared Sidekick attachments grant no submission rights.

## Attaching to the live Sidekick

**Start new chat** in an established child offers a fresh reference inline to
the same live REPL before selecting its different conversation. The receipt shows
the actual `xmd repl --attach <sessionId>` command and `{sessionId: "<sessionId>"}`
for later parent composition. In the workspace, the receipt says
“Save this reference before you continue.” above **Continue** and **Cancel**.
**Continue** retains the person's acknowledgement and activates that
conversation. Frame acknowledgement and UI loss leave the offer pending.
Before **Continue**, reattaching with the original ID shows the same offer.
**Cancel** joins and retires its unused endpoint. The older layout labels these
actions `[saved reference; continue]` and `[cancel switch]`.
After activation the old endpoint/UI service and host lease join before the new
instruction starts. Explicit fresh attachment sends nothing. Old references
refuse attachment and selection but retain the owning parent's Shutdown authority
over the same child. Shutdown through either owned reference ends all its
associations; saved ended IDs recreate nothing.

Replacement handoff keeps an acknowledged, canonically selected association
even if its continuation fails. An association that was never selected is
retired instead.

The entry composition `Agent name="xmd"` with a canonical Session starts a
parent-owned headless child before `XMD.Session` reads its exact `{sessionId}`.
Reading sends no Prompt; Session names remain labels and distinct declarations
have distinct identities. The shipped Guide.Children chapter and REPL.Syntax
describe startup, later selection, `xmd repl --attach <sessionId>`, detach and
Shutdown using ordinary host facts. No provider-private file is required.

Before document code, entry assembly captures the child manager and identity
setup. The factory-delivered setup associates preparation with the exact
opaque request and the genuine finished Session object with its child. Labels,
Context, copied Session properties and JSON references establish no parent
Shutdown authority.

Canonical `Agent name="xmd"` Session placement records
`{type:"xmd_session", name: sessionIdentity + "/xmd-child"}` with result exactly
`{sessionId}` in the issuing document's journal before acquiring child
resources. Only the live allocation body permits fresh startup. Trusted setup
forwards the original construction configuration to genuine activation, returns
its original failure without acquisition, and acquires only after its successful
Result. Genuine finish settles the provider-issued Session unchanged. An
unfinished document restores allocation and performs exact live lookup; an
ended original refuses without recreation.

The child's private endpoint validates its exact live owner/execution/conversation/cwd
association. A symlinked temporary path resolves to a validated canonical private
location; an unsafe location refuses with an actionable directory requirement.
Its ACP/UI question and permission response capability belongs to this child
connection. The prepared Sidekick attachment described below retains its original
rights and still cannot answer questions.

A headless child's opaque address association contains only `version`,
`transport`, `socket`, `owner`, `execution`, `conversation` and `cwd`. The public
sessionId binds the live root and its exact selected conversation; outer ACP
session IDs are connection mappings. Native publication and cleanup preserve
ownership, mode, no-follow and identity-checked protection, including after
canonicalizing a symlinked temporary input.

A POSIX REPL can initialize its Sidekick and publish a private attachment without
UI input:

```sh
xmd repl --sidekick-acp /absolute/private/attachment.json
xmd sidekick acp --attach /absolute/private/attachment.json
xmd sidekick read --attach /absolute/private/attachment.json status
```

`--sidekick-acp` occurs once and requires an absolute file name. It is off
when omitted. Unsupported hosts refuse the option; the ordinary REPL remains
available. Attachment is specific to this Sidekick, independently of repository
ACP. If no conversation is selected, startup sends one real initial Sidekick
message through the root's dispatch and waits for its joined completion before
publishing the attachment. The message asks for a brief readiness reply without
entry submission or draft changes. Existing selected history is reused without
another initialization message or provider setup. Initialization failure is an
observable startup error and leaves no published endpoint. Omitting the option
keeps ordinary startup passive.

Initialization changes no provider, model, effort, includes, permissions or
native identity. It uses the same entry admission and pending/uncertain-effect
rules as every Sidekick message. A conversation switch invalidates the
attachment.

The descriptor is an exclusively published regular mode-0600 file in an
owner-controlled parent, pointing to a Unix socket inside a fresh mode-0700
directory. Symlink, occupied, insecure, stale and mismatched descriptors refuse.
It binds one live owner, execution, conversation and canonical project cwd;
it contains no native session identifier or credential. Exit joins command work,
connections and subscriptions, closes the listener, and removes only names whose
identities still belong to this owner. Replaced files remain intact.

The stdio command speaks ACP protocol 1 using SDK 1.3. It accepts text and
advertises load and close, with no filesystem, terminal, MCP, configuration or
additional-directory authority. An issued ACP session names an attachment to
this owner, not a new Sidekick. Exact load and cwd validation replay public state
without a prompt or write. A failed load fences fallback creation on that bridge.

A prompt uses the same root-owned dispatch and admission as UI Send. It stays
pending through generation, controls, entry submission, automatic feedback,
questions and joined cleanup. Public activity and provisional previews use tool
updates; assistant text comes from acknowledged, evaluated Output. An earlier
answer or bare `end_turn` does not prove joined completion. Acceptance metadata
marks the actual saved message; completing-RPC metadata separately names the
joined exchange. Neither resolves uncertain underlying-provider feedback or
supplies a product verdict.

Removing a waiting attached prompt or ending the REPL with **Exit REPL** or
Control-C settles that exact `session/prompt` with `stopReason: "cancelled"`
on its originating connection.
The prompt has no saved message or provider turn. Exit closes queue admission
and sends each waiting prompt’s result before closing the attachment transport.
Already-started exchanges keep their existing lifecycle.

EOF and bridge loss detach observation while the live producer retains its
reservation. Explicit ACP cancel captures and joins only that attachment's exact
current exchange; close does so before releasing its mapping. Neither closes
the underlying conversation nor cancels an independently admitted entry. ACP
cannot clear the unsent composer, take over a held draft or answer a question.
The existing UI remains the question's answer authority.

Closed passive reads are:

```text
xmd sidekick read --attach FILE status
xmd sidekick read --attach FILE message MESSAGE_REF [--follow]
xmd sidekick read --attach FILE entry ENTRY source|prompt|output [--cursor CURSOR]
xmd sidekick read --attach FILE entry ENTRY journal [--yq EXPRESSION] [--max-bytes POSITIVE]
```

Prompt pages additionally accept `--prompt POSITIVE` and
`--field request|reply|error`. References come from acknowledged owner status;
an unassociated saved message remains unknown. Follow takes a race-free snapshot
and subsequent updates for that exact message, without dispatching, evaluating
or appending. Source, Prompt and Output pages retain the existing text windows. Their opaque
continuation restates the resolved entry/prompt
and binds the execution, conversation and view; a newer entry cannot retarget
it. Journal instead accepts ordinary `--yq` and returns exactly `value`, `next`,
`prev` and `last`, with the same complete-input query meaning and pagination as
REPL.Entry.Journal. Reuse navigation as `--yq` with the same positive entry;
`--cursor` is refused for Journal; `--yq` and `--max-bytes` are refused for other
views. Journal's optional `--max-bytes` is a positive safe integer byte count for
the complete compact UTF-8 JSON `{value,next,prev,last}`, including escaping and
navigation. The private envelope and newline receive additional room automatically.
Navigation carries the applicable budget, and a later explicit argument overrides
it. The client forwards inherited policy as `maxBytes` too, so an older pinned
host whose closed schema cannot honor the argument refuses instead of silently
using its fixed limit. No host is replaced, restarted or reloaded. Omission keeps
the existing default. Reads accept no file path, source or write operation, and
no other view gains a limit override.

A new authenticated connection to the same surviving root reads that exact
entry's session-owned `execution` observation alongside its retained Journal.
The original submit connection need not remain attached. After root loss a saved
journal has unknown execution, and the old attachment refuses; no replacement
host or cold attachment endpoint is created. The attachment's status lists
entries from the acknowledged history. Each row's `entry` is its one-based
admission order, and `status` has the same meaning as on the entry read
pages. In particular, only the live printing entry without a terminal
outcome is `running`. Idle Sidekick status proves no entry outcome: a live
entry can be awaiting Elicit while `busy` is false.

The private versioned framed protocol bounds Sidekick message text and each
direct source part at 64 KiB, descriptors at
16 KiB and ordinary frames at 1 MiB. Only a matching configured Journal value
reply may exceed that frame bound, within its usable page budget plus exact private
framing room. The receive allowance is established before input; each send carries
its own allowance. Each observer has at most 64 pending public updates.
Malformed or slow observers detach safely; a subsequent exact read/follow
obtains the owner's current facts. After owner-process loss joined completion
is unavailable, rather than reconstructed from a saved preview or text.

## Selected Plugin session services

`xmd repl` assembles the same bundled `@executablemd/git` Plugin value with its
own entry-history admission rather than installing it directly. Git contributes
the vocabulary and its two domain admissions. The command contributes its
entry-history admission from inside the same contribution, so admission runs
within each execution's own journal read rather than being attached outside it.
The assembly keeps the bundled Plugin's name, identity-based deduplication and
place in Plugin order, and delegates every other command untouched.

Selected Plugins may return a CLI-owned `repl` contribution from
`@executablemd/cli/api`. `initialize({ workspace })` runs once per live logical
session after route and history validation; its resources end with that session.
A child initializes independently in its own workspace. UI attachment, detachment
and history inspection initialize nothing. Failure or cancellation joins prior
setup before entry work, conversation work or attachment publication begins.

The CLI exports `Repl` and `ReplApi` with an `initialize` operation using that
same argument. The logical session owner applies selected callbacks through this
operation in selection order. Extension objects and callbacks are retained before
session work; malformed contributions refuse, and extension-only installations
remain selected. The first selected initializer is outermost and cleanup unwinds
in reverse order.

`repl.components` declares identity components once. The ordinary entry vocabulary
and eligible Sidekick forms derive from those declarations. Additional identities in
`repl.sidekickComponents` belong exclusively to the response vocabulary. For both lists,
absent generated metadata offers no generated form. Canonical identity, form dispatch and effect
permissions still decide execution. `repl.sidekick()` runs once per live
conversation after its provider is installed and before capture, sharing initialized
session state. A contribution composes a held turn by installing ordinary
default-max `Agent.prompt` content and resource middleware there, which changes
the delegated text and the stream above that turn's own terminal and nothing
else. Its resources and middleware end with that conversation;
entry Prompts inherit none of them. Command installation contributes package
documentation through the existing documentation helpers and starts no session
service. Documentation lookup grants no execution authority.
Contributed Sidekick invocations use host-owned intent/outcome recording. Intent
acknowledgement precedes the body; accepted values reach designated feedback after
component and callback cleanup join. Core supplies the per-call cancellation fact:
a cancelled call leaves intent unmatched, while an ordinary failed call retains
its known outcome. A response Stop does not classify every invocation as cancelled.
The Plugin receives no private journal. Syntax, Submit, Elicit and builtin controls
keep their existing feedback and recording ownership.

The Sidekick recorder receives its protected-return projection closure
directly from the conversation-owned privacy installation and retains that
installation through joined cleanup. Projection changes only the recorder's
observation, leaving the selected Result and live binding intact.

`repl.tabs` contributes ordered Sidekick tabs, including from an installation
that contributes only tabs. The CLI API exports `defineReplTab` and its
authoring types. A tab ID begins with a lowercase ASCII letter and continues
with lowercase ASCII letters, digits or hyphens. IDs are unique across
selected contributions. Plugin identity deduplication, Plugin order and
declaration order also apply to tabs. The CLI validates the selected
descriptors before opening a session.

After each contributing initializer, the session opens its tabs in declaration
order with the established workspace. Each retains one source with an initial
UI state, an immutable current model, a change stream and an effect operation.
The owner reads the initial snapshot and subscribes once. Change signals request
a fresh read. A child opens its own sources. A failed open unwinds earlier
setup in reverse order. Closing joins pending effects and subscriptions before
releasing the sources. Screen attachment and history inspection open no sources.

A tab's pure, synchronous label depends on its model. Its pure, synchronous
view depends on the model and the tab's state. Models and unchanged state retain
their references. The host retains the latest label and body separately and
prepares only the selected, presented body's view and fitted list. A view
offers keyed rows, fields and at most one keyed list. Part keys, item keys
within a list and its declared trailing control names each have unique scope.
The CLI validates those keys before mounting the body and derives its own
identities across tabs. Terminal dimensions, parent size, focus and viewport
position belong to the host.

Enter and literal Space can bind distinct actions on rows and items. An item
and its trailing controls send the item key. The list mounts controls for the
admitted rows and offers trailing controls only for the focused item family.
Wheel moves three fitted rows at a time within the viewport and preserves the
focused item. Up and Down reach list neighbours before any declared fixed
destination or boundary action. The host reveals a fitting item as a whole
and starts with its first row if the item exceeds the viewport. A field sends
its complete edited caret and can bind Enter and Escape. Freedom owns focus
and recovers to surviving controls when an item disappears.

A mounted action uses the model that produced its description. The tab
decodes its detached payload before typed update receives it. A rejected
payload or a retired target produces no update. Field editing uses the latest
adopted model. The synchronous update returns state and can request one
effect, reveal a control, report a refusal or clear it. The session stores the
state before running the effect on its serialized input path. Completion
returns once to the originating tab's update with the latest source model
and can settle state, refusal and reveal. The session performs no further
effect from that completion. Reveals apply only while the originating body is
presented. Cancellation joins the work without delivery or retry.

See [Writing a Sidekick tab](../packages/cli/repl-tabs.md) for the CLI API
and a complete contribution.

Recording correlates intent and outcome by the exact observation object and
keeps the response owner selected through joined cleanup. Ordinary entries
attach no host invocation observer.

## Who owns what

When eager ensure refuses to continue the original conversation, the failed
result still offers **Start new chat** after the attempt is saved. An explicit
plain request also offers Retry when its exact input and identity remain known;
a request carrying unreconstructable feedback on this pre-send path does not. A
subscription failure that reached canonical begin keeps its existing
recovery behavior. The entry Journal reads the canonical saved failure.

The host acquires one protected-input installation before each producing entry’s providers. It keeps that owner until those providers join, safely seals each independent output channel, and then disposes live input and pending text. Output received after disposal refuses instead of falling back to raw forwarding.

Only the REPL terminal renderer writes presentation bytes while the interface
owns the terminal. Each entry installs its downstream process display handlers
before acquiring execution resources and keeps them through joined teardown.
Cleanup output belongs to that entry even after root Close, while another
history position is selected, or while Sidekick is active. Arrival wakes the
screen without moving selection, focus or either editable draft.
Ordinary `xmd run` retains its existing foreground forwarding.

The chat attaches “Feedback receipt unknown.” to the response identified by the
retained feedback request. A late update, retry or reopen projects the same
notice once at its origin. Earlier answers and later Rounds keep their own
outcomes. When the owner cannot be established, the recovery records and
actions remain available without an attributed chat notice. A failure recorded for a specific turn appears with that turn. Completing the same dispatch does not repeat it in the workspace status line. The chat shows the full instruction
from an unused recovery decision. Beside the saved instruction or reference confirmation controls, the active
conversation shows “A saved recovery decision needs your confirmation.” once
for that decision. The cue, recovery details and action labels start in the
conversation text column, four cells after the opening marker bracket. Wrapped
lines keep that column. The fixed refusal above **Start new chat** uses one
row, with an ellipsis when the diagnostic exceeds the available cells. The
saved failed turn retains the full diagnostic. Using or withdrawing the decision clears the cue.
**Use saved instruction** loads the text into an
empty Message composer. Send requires a separate action and checks the exact
saved text again. The chat and
entry output remain available in their reading surfaces. Navigation, resizing
and inspection send nothing and retain no decision.

After the exchange and cleanup join, an explicit Send from Message can bind a
distinct new instruction to the original conversation. The owner reconciles the
entire unresolved Submit set, checks the remaining request and control frontier
and establishes exact ownership before binding the decision. This exchange uses
the existing dispatch slot. With earlier messages waiting, or while Sidekick is
[stopped](#stop-and-start-sidekick), Send never passes them: the instruction
takes its place in the queue, or is refused with its text kept while a failure
holds the queue. The prompt carries the new instruction and recovery
context. The interrupted payload, prompts, controls and entries are not replayed.
Unknown old receipt remains visible and running entries retain their lifetime.

A human Sidekick Stop during automatic feedback retains a `human-stop` record
after cancellation and cleanup join. It binds the exact retained prefix,
unresolved requests and unfinished controls. It proves the local join only.
Cold continuation still requires exact retained clean ownership. A later
request, another active conversation, a new unfinished control or a used
decision ends the Stop's eligibility. While feedback receipt is unknown, ACP,
Retry and TODO messages are refused at admission.

When ownership or exact native session load refuses, the fixed status gives the reason and offers
**Start new chat**. In a local REPL this prepares and selects a different
same-agent conversation without a prompt, keeping both drafts, entry history
and the prior chat. An established attached child uses the
[reference handoff](#attaching-to-the-live-sidekick) and captures its distinct
instruction from Message.

An unselected retained replacement preparation is withdrawn by the first
deliberate fallback action. A further action is required to prepare a fresh chat.

A cold original continues only with exact retained clean ownership evidence.
An outer failed Prompt outcome or unreadable/fatal canonical history refuses.
A free lock or forced release supplies no joined-stop evidence. Deliberate
abandonment prepares a different same-agent conversation before canonical
activation; setup failure leaves the original selected. Recovery decisions bind
the exact retained prefix, uncertainty positions, unfinished controls and one new
message. A used decision cannot dispatch again; an unused one requires renewed
deliberate action and exact checks. No inspection or reference record dispatches
a message. Fatal recording failure retains precedence and causes no compensating
history append.

Repository and issue behavior belong to the entry that is executing, and to
nothing wider. The command selects it; the entry's own task prepares it, once, inside
that task, and everything it takes — the Git session it reads through, where it
looked for a checkout, the managed checkouts it selected and the hold on each
of those — is released when the entry is torn down. The selections an entry made are its own: a continuation rebuilds
which checkouts it was working in from what it recorded, and rebuilding them
reaches nothing. Each entry reads and writes its own range of the one history, so
the same text typed twice is two sets of records rather than one replayed, and
the entry after an interrupted one replays nothing of it however identical its
text. No second name for the entry appears in a record: which history an entry
may continue is the range it was given. Reading is not owning: a settled
history, a frozen position and a refused location prepare nothing, look for no
checkout and hold nothing. A host that registers no recording runs the same
file work with nothing retained, which is what Node does even in a marked
workspace. Deno, Bun and compiled hosts retain workspace file work through their
entry recorder and retain the repository operations that host provides.

An entry's publication and issue work are named by the execution and the
entry's own position in it, and by nothing else. Two entries holding identical
text are two entries; an entry of another execution is somebody else's; and a
tracker URL, a prop, a component answer and anything else a document can write
take no part in it. That is what makes the interrupted upsert above answerable:
the key is derived from facts that survive leaving and coming back.

Components receive immutable view data and answer with a typed semantic action.
They hold no events, no history, no session, no repository and no host operation,
so a keystroke cannot reach the file except through the one place that owns the
product's state. Focus belongs to the mounted tree: Tab and Backtab traverse its regions,
a drawer contains it while it is open, and the control that has it is marked.

**Keyed commit and mounted lifetime.** A parent offers its complete child set.
The tree validates all of it before any mutation, applies additions and updates
before removals, sets canonical order, and acknowledges only after commit.
Identity is parent, key and type: redescription preserves the node and its
running lifetime; a changed key or type replaces it.

Validation is synchronous and effect-free. It attaches, updates, draws and
removes nothing, moves no focus and advances no frame. Commit repeats the same
predicate over the actual apply inputs; validation is no reservation and need
not have been called first. Children must be descriptions issued by the tree,
sibling keys must be unique, at most one child may request focus, and requested
focus must lie inside the innermost modal. There is no caller-supplied layout
policy or second validator; layout belongs to the parent. An absent description
leaves no mounted node, input, focus, frame contribution or output.

Construction is synchronous inside commit. Ongoing work belongs to the node's
scope; render bodies own no resources. Event dispatch walks the target's own
mounted ancestry and the first handler produces the typed action. An unhandled
normalized event is an explicit failure.

Normalized input is decided once, at the host, which names an event shape and a
position and never an action. Text is its own event and goes to whichever field
has focus, and to nothing at all when a control has it rather than a field — so a
keystroke never edits a field nobody is looking at. Ctrl+G, then 5 reaches the
editor or New Round when the Draft destination is offered. The decoder names
navigation keys, including Alt+Up/Down and the Control-G focus prefix. Unassigned
Control or Alt chords are discarded as a unit. Control-J,
Enter carrying only Shift, and Enter carrying both Control and Alt — how
Terminal.app sends Shift+Return as `ESC CR` — are text containing a newline on a
press or repeat, and a release is nothing. Plain Enter stays Enter. Control-C is
named as an interrupt rather than decided here: the focused Message clears with
it, and anywhere else the command leaves. A pointer is resolved against the exact frame that produced
its coordinates, so a stale frame, a node that has gone and a target behind a
drawer all reach nothing — and activating a control with a pointer produces the
same action as pressing Enter on it.

Hit-testing is half-open on both axes. Bounds must be whole terminal cells;
fractional bounds refuse rather than being rounded into a different target.
Published frame bytes, bounds and target maps remain immutable across later
renders and renderer recovery, so a held older frame keeps its original answers.

When the layout engine reports a duplicate ID, the diagnostic gives the
requested viewport, the rendering pass, and the positions and enclosing layout
of repeated explicit IDs. The listing keeps the first two opens for each
reported ID. If the explicit IDs are unique, it reports that and
includes a bounded sample of opens. The diagnostic omits rendered text.

Wheel input carries decoded direction and coordinates. The presented frame
resolves those coordinates to a live mounted viewport owner independently of
control activation targets. Dispatch uses that frame's tree revision and the
owner's mounted ancestry. Stale input, a removed target or a target outside the
top modal reaches nothing. A wheel event never means a click or focus request.

Presentation time has one owner: a single acknowledged frame stream, advanced only
once every subscriber has applied the previous timestamp. A settled screen
schedules no timer.

A frame subscription owns its demand; cancellation removes that demand without
acknowledging an unapplied timestamp. With no subscriber there is no frame
timer. An animation spanning components belongs to their nearest common mounted
ancestor, and ends with that ancestor rather than independent descendant clocks.
Presentation time changes no journal, route, model selection or execution pause
state. A measurement requested for an action creates no frame subscription or
acknowledgement.

Frame preparation revalidates terminal size on every attempt. A size change
abandons and rebuilds the preparation. Rebuilding is bounded per frame, with no
final attempt exempt from validation: exhausting that budget releases the
subscription without applying its timestamp and defers to the next frame,
rather than presenting contradicted geometry or ending the command.

Each connected UI numbers presentations locally and acknowledges only after its
raw frame bytes have been presented at matching dimensions. For the full-screen
terminal, presentation wraps those bytes in the synchronized output markers
described below; the markers are terminal output, not part of the attachment
frame or its acknowledgement. The root preserves this order:
frame subscription, tick, current size, commit/layout/render, presentation,
then acknowledgement. Refused resize redraws without acknowledging unapplied
geometry or accepting stale targets. Slow or failed connections release their
own lease and frame work; a detached root holds no screen frame demand.

The full-screen REPL presents each non-empty frame between DEC synchronized
output mode 2026 begin and end markers. The markers enclose the whole terminal
write, including cursor movement, clearing and the first background query when
present. An empty presentation adds no markers. Inline `xmd run` forms use their
own terminal modes and keep their unframed output. On exit, the full-screen
terminal sends the end marker before restoring the previous screen.

Submitting is not on the input loop. Validating a document and starting an entry
both suspend, and the keyboard belongs to the person throughout: the draft keeps
taking what they type, Pause and Exit keep working, and what the submission
finishes with is reported back to the loop rather than written from inside it, so
the screen has one writer. There is one next entry slot, reserved before the slow
part begins, and one gate decides who takes it — a person pressing Run and a
reply asking for the same thing are answered on the same terms.

What the gate decided is checked again when the entry actually starts, because
validating suspends and everything the decision rested on can move while it
does. A person who walked back to a recorded position, typed into the draft, or
withdrew the request has changed what they are asking for, and the submission is
refused at the start rather than admitted on the strength of the earlier answer.
A refusal there admits nothing, appends nothing and leaves the draft where it is.

A person's Submit reserves the draft exactly as written. A reply's Submit
formats the draft with the shared [formatter](formatter-spec.md) after every
other check has allowed it and immediately before it reserves, with nothing
suspending between the two. The reserved source, Submit intent, admitted entry
and recorded source are the same formatted bytes. The editable draft keeps its
text and revision, so the check at the entry's start still compares the draft
the reply submitted. Source the formatter refuses reserves nothing, writes no
intent and admits no Round: the reply receives the formatter's diagnostic as
that Submit's refusal, and the draft stays editable for a replacement. A draft
a person has taken over is refused before it is read by the formatter. Reopening
compares recorded bytes and formats nothing.

A reply's submission is written down before the slot it took is acted on; a
person's Run is not. The difference is who is waiting: a person pressing Run can
see what happened if the process dies, and a reply asked for an entry inside a
response that is itself retained, so something will read its controls back. The
Submit intent therefore binds what it took: the entry id it claimed, the exact
source, the draft revision that source came from, how many entries preceded the
slot, and — separately from that count — the entry journal the slot was counted
in, as a record count with the byte count and digest of exactly those records.
New root admissions carry the strict normalized absolute project pair
`executablemd.repl-placement: { projectDirectory, canonicalProjectRoot }`.
New Submit intents carry the identical pair in `submit.placement`, beside their
existing reservation binding. Unknown members, malformed pairs and mismatched
intent/admission pairs refuse. Existing `workspace: true` is mutually exclusive
with project placement and preserves its session cwd and managed-root meaning.
Completed placement-less history remains inspectable; unfinished placement-less
history refuses live continuation. No record is rewritten or upgraded.

The count and the journal binding are different facts. A count of earlier
entries names a slot; it cannot say which records preceded that slot, so a
different valid history of the same length satisfies it. Only the retained bytes
distinguish them, and they are measured off the file rather than from re-encoded
records: re-encoding rebuilds an envelope in the reading process's own member
order, which is a valid encoding of the same history and not the same bytes.

They also have to be the bytes of the whole history, not of the prefix the
screen is reading. A screen opened at a recorded position keeps showing that
position, and that is deliberate — but where somebody is reading is not what the
next entry is called. Both submitters count the entries the file holds, so the
person's Run and a reply's Submit cannot disagree about the next slot, and a
reopening reconciles a reservation against every entry rather than against the
ones its opening happened to include. A history this process cannot read
supplies no count at all: it refuses, because an unreadable history is not an
empty one.

The bytes have to be *acknowledged* ones. Owning the next slot stops another
submitter taking it; it does not stop an append already issued from landing, and
a file that only grows still has a moment in which a record has been written and
not yet acknowledged. So the order is: establish that the session will take an
entry at all, let the entry writer settle, then bind, then acknowledge the
intent. A session that is ending, running an entry or following an unsettled one
refuses before any of that — a refusal is a refusal, not work that waits for the
entry in flight, and a refusal discovered after the intent was written leaves a
record claiming an attempt that was refused on terms it could have asked about.

Reopening answers any Submit intent that has no outcome before it admits
anything else, and answers which history first. If the entry journal no longer
begins with the records the reservation was taken against, that refuses — before
either finding, because reporting that nothing took a slot this reading cannot
locate is as much a claim about the history as reporting that something did.
Once the binding holds, the reservation is found by the slot's ordinal, the entry
id and the source together: the slot is either occupied by the entry it named
under the bytes it reserved, or nothing took it. Those are two real states — a
process that stopped before the entry existed, and one that stopped before the
receipt — and anything else is the two files disagreeing, which refuses rather
than picking. Records after the bound prefix are ordinary; the entry the
reservation reserved is one of them.

Placement matching happens before session opening can initialize or resume the
unfinished final entry. It reads the original relevant Submit even after its
control is settled, so another reopen preserves placement. A completed entry is
projected without execution, and old records are never rewritten.

The finding is projected cold, with nothing appended and no conversation opened,
and is retained at the next explicit mutating action. Nothing is acted on: an
entry that was never admitted is not submitted now, and one that was is not
re-run.

What a reply reads is about the history rather than about the screen. A person
standing at a recorded position, inside a nested scope or on either tab has
changed nothing the file says, so the reads answer from the acknowledged head —
and the bindings read is the projection's own record of durably published root
values, not the pane that displays them. A running entry's text is the one thing
no record holds; it is credited to the entry whose task is producing it, because
the overlay a screen shows answers at the position its session was opened at and
would otherwise report an earlier entry's retained output as the running one's.
No read starts an entry, resumes one or waits for one: a running entry's window
is a truthful snapshot of what it has printed so far rather than a promise of
more.

A live `HostExecution.bindings()` read uses the original execution's captured
disclosure policy, including the exact scanner its journal gate adopted; a
later same-name Context cannot replace it. A secret refuses the read whole.
After a suspending read, the session revalidates the exact running entry before
layering those live values over retained head values.

A reply's own vocabulary and an entry's are described separately, because they
differ: a construct that is ordinary in an entry can be unavailable in a reply.
A reply may write core's own `<Cwd />` and `<Query />` beside its controls, and
their results belong to the reply rather than to feedback. A project component
named `Cwd`, `Query` or `Elicit` serves documents and does not replace core's in
a reply.
The compact response surface is derived from what is admitted. A control
supplied with a definition that declares `returns` is listed with an `as`
binding in each admitted form. The paired `Sidekick.Todo` edit requires an
`as` binding and is listed with one. The self-closing read is listed bare and
accepts an optional `as` binding. Entry syntax is a read over the ordinary entry's
current registry, finalized includes and host declarations. The index uses
core's structured symbols. Named lookup uses core's
[full reference selection and renderer](executable-mdx-spec.md#531-syntax--the-protected-symbols-component).
It carries the existing assertion defaults, including Assert, AssertEquals and
AssertThrows, without entering the broader CLI run profile's testing, Verbose
or web bootstrap. Each ask reads current session component files; Plugin selection is
captured once per command, and another configured command describes its own
selection. Earlier saved discovery stays historical feedback.

Bare `<REPL.Syntax />` returns a compact index with exact names in symbol order
under their existing categories and a copyable named lookup. Each purpose uses
the symbol's trimmed description, collapses whitespace to single spaces and
takes the text through the first period, question mark or exclamation point
followed by a space, or keeps the whole description if none matches. A missing
or blank description points to the named reference.
An origin-only repository TypeScript component instead says its contract is
unavailable without importing it. A purpose longer than 160 UTF-16 code units
keeps the first 159 and an ellipsis. Markdown escaping follows truncation.
The index omits prop tables, schemas, detailed usage and origin boilerplate. `<REPL.Syntax names={["If", "File"]} />`
returns complete selected references, including engine and installed structural
forms, props and parent constraints. Canonical bare `<Syntax />`, CLI syntax and
version-1 JSON keep their existing formats.

The index omits testing-package components absent from the ordinary
profile and points to Markdown tests. Named lookup can describe those components
with availability `no`, their package documentation, a complete test example and
the supported REPL.Test invocation. Ordinary same-named components keep their
usual precedence. Names absent from both contexts refuse, including a mixed
request containing an unknown name; no partial documentation is returned.
Availability means resolvable in the described ordinary entry, not authorized for
every effect or guaranteed successful. Describing admits and authorizes nothing;
reference-only registrations and middleware end with the ask. CLI xmd syntax
and xmd run retain their run-profile assertion support.

Assertions run directly in ordinary entries with their existing forms and prop
validation. A passing assertion continues:

```md
<Let as="actual" value={2 + 2} />
<AssertEquals actual={actual} expected={4} />
<Output>Check passed.</Output>
```

An unhandled failing assertion fails only its entry and prevents later ordinary
effects in that entry. Its diagnostic retains the comparison details, and the
entry joins its owned cleanup before the session admits the next entry. The same
session can then execute another entry normally.

Assertion registration activates no testing and installs no TestAgent. A bare
canonical Test in an ordinary REPL entry still refuses because no testing
behavior is installed; its body does not execute. This differs from ordinary
xmd run, whose inactive testing package skips Test bodies. REPL.Test retains its
explicit isolated testing execution.

The host's facts are read where they are known. The working directory and the
platform are contextual and read at the ask; the runtime, the build and the
release it belongs to are stated by the host a runtime entrypoint installed; and
the command's own come last — where a declared name is looked for, which Plugins
it installed, and how an Agent permission request is answered. The Plugin
selection is reported as names, in the command's order, and never as the values
that provide what they contribute. A fact the host cannot state is reported as
an explicit unknown rather than omitted or given a default, an empty Plugin
selection is reported as none rather than left out, and a host that describes
itself not at all refuses the read rather than returning a snapshot with a hole
in it.

The Sidekick belongs to the execution, and one explicit message is what makes it
act. One is acquired per running REPL — for a fresh execution, a cold reopening
and either storage shape alike — and selecting a tab, navigating History,
selecting an entry or resizing reaches that same conversation rather than
creating another. Reopening restores its conversation and its chat and asks a
provider for nothing. It opens no handle, sends no turn and appends no
Sidekick history. An execution still held in the older
single file is upgraded by that first message and by nothing before it, and
while that handoff is in progress the screen holds new entry admissions and says
so — an entry already running continues through the same movable writer, keeps
its execution id, its route and its task, and its later appends reach the file
the pair published. Those appends wait for the handoff rather than racing it: a
record issued after the history's bytes have been copied is held until the
writer has moved, so nothing lands in the file the pair superseded and the
history the pair names is the whole of it. Typing, Send and Stop stay usable
while a record waits.

Storage handoff arms release before the entry-writer hold can wait for an
in-flight append. Held appends resume on the published entries file after
successful publication, or on the original file after refusal or cancellation;
cancellation during acquisition cannot strand the writer hold.

The screen is drawn again whenever the Sidekick's own reading or busy state
moves, not only when somebody presses a key: a reply arriving, an automatic
follow-up starting, a cycle failing and a joined Stop are all things no keystroke
announces. That notification carries nothing and authorizes nothing — the screen
reads the conversation afresh when it is told to look.

Sending accepts the exact text, UI revisions and origin into the live owner's
FIFO across UI, delivered ACP and eligible TODO wake messages. Sixteen messages may wait beside the
one active exchange. Each message is at most 65536 UTF-8 bytes; a full queue or
oversize message refuses before clearing text, with no eviction or truncation.
A successful composer submission clears only its accepted Message revision.
Newer typing survives; Retry consumes no composer text and ACP changes neither field.

<a id="live-feedback-exception"></a>

The **live feedback exception** sets aside one unresolved feedback record,
identified by its position in the conversation record. The live owner binds
that position to the current exchange's exact provider request.
This can be a feedback-only request or a queued message's request carrying the
completed round's results. An otherwise eligible message can enter the FIFO
while either request is live. An earlier record with the same text, a mismatched
acknowledgement and a pending recovery decision remain subject to the guard.
The exception ends with the request's ownership and is absent on cold reopen.

Queue admission starts no additional prompt, evaluation or writer. Before a
waiting head starts, the owner checks eligibility again. A refusal leaves the
head queued without sending it and shows the reason in the queue hold.
**Remove message** withdraws that exact item and starts no turn. A failure
hold stays in force while messages remain and clears when the last item is
removed. A reply failure leaves an empty queue unheld, with **Send** available
as soon as the exchange settles. The feedback guard remains independent of
the queue hold, and [explicit recovery](#who-owns-what) uses a distinct new
instruction to address unresolved feedback.

<a id="stop-and-start-sidekick"></a>

**Stop Sidekick** ends the Sidekick's execution and joins it; admitted Rounds
keep running on their own terms. Sidekick then stays stopped, with or without
waiting messages, until **Start Sidekick**. While it is stopped, an admitted
message joins the queue in arrival order and starts nothing, and no TODO wake is
delivered. Removing every waiting message leaves it stopped, and so does a
**Start new chat** that fails. **Start Sidekick** appears once the stopped
exchange has joined. A Start that arrives earlier takes effect after the join,
and only the latest Stop or Start counts.

Stop also covers a message still being prepared for sending. That message is not
sent and stays at the head of the queue, and a preparation that finishes late
sends nothing.

A reopened Sidekick with a saved waiting queue is stopped. So is one whose chat
retains a Stop of automatic feedback, even with nothing waiting. Message and the
editor's **Ask** then add to the queue. Without a retained Stop, removing the
last saved message releases the reopened queue.

**Start Sidekick** starts fresh execution in the same chat. It takes the next
waiting message once, in FIFO order, or waits for the next message when none
is waiting. The interrupted exchange stays in the chat. Its message, feedback
and effects are not replayed: the next prompt carries at most the account of
what the stopped response did. A Round outcome that arrives after the Stop
neither resumes the interrupted exchange nor becomes feedback for the new one.

Feedback whose receipt is unknown does not block the message Start takes. That
message ends the interrupted exchange through a `continue-original` recovery
decision before it is sent, whether it came from Message, the editor, a saved
queue, **Retry** or an attachment. After a Start with nothing waiting, the next
message from Message or the editor does the same. So does a message sent from
Message while Sidekick is neither stopped nor holding earlier messages. No
second confirmation is asked for.

The decision binds the message and retires the unresolved requests and controls.
The person's Start or Send authorizes it, so its origin is the local interface.
The message keeps the origin it was admitted with: an attachment's message is
recorded as that attachment's, and its client can still cancel it. When it is
cancelled during preparation, Start takes the next message.

The decision's basis is the exchange this process joined, or verified retained
clean ownership after a reopen. When neither is established, the head stays
queued and the hold gives the reason; involuntary recovery and **Start new
chat** keep their own conditions. The prompt carries the new message and says
that earlier feedback acceptance remains unknown. The chat keeps “Feedback
receipt unknown.” as the record of that uncertainty and never reports the
acknowledgement as missing. New attachment, automatic and **Retry** messages are
refused while the receipt is unknown. A pending saved recovery decision keeps
its own confirmation.

Waiting work has no ordinary saved message record. When it starts, ordinary saved
acknowledgement releases only matching Draft takeover before response controls
run. The entire exchange and its cleanup finish before the next starts. Human
Sidekick Stop holds remaining work until Start Sidekick.
Attachment cancellation ends only its exact exchange and does not stop
Sidekick. If acceptance remains unknown, the independent eligibility recheck
holds the waiting head until Start. Ordinary failure holds without
automatic retry. Fatal failures retain their authority. Pending work must be
removed before ordinary agent replacement.

Clean Exit saves waiting messages submitted through the local composer and
questions submitted through the editor’s **Ask** action. One that has started but was
neither saved nor given to an agent is still waiting, and is saved first.
Reopening the same execution restores them in order, held until Start Sidekick.
The interface does not announce that waiting messages are saved or restored.
The snapshot is separate from the unsent composer draft and from the admission
history. Reopening neither admits these messages nor restarts interrupted work.
Starting uses the ordinary dispatch checks and admits a message only when it
starts. Removing a message or starting it takes it out of the queue that a
later Exit can save. Requests from attachments and automatic work end with
their live owner. An unexpected process loss saves no queue.

<a id="the-sidekicks-question"></a>

A reply may ask a question, and it is answered in the chat, right under the
message that asks it. The form is there as soon as the question is. Arrival
changes no selected tab, no route, no History position, no focus and neither
composer, and a chat somebody has scrolled stays on the rows it was showing. The
form appears there as part of the conversation and covers nothing.

While one waits, **Answer Sidekick** is [among the Sidekick's controls or in the
divider above them](#message-and-the-sidekick-tray). It brings the chat to the form,
opens it again where it was closed, and puts focus in its first field. It is
not drawn while the form has focus. While the
conversation is hidden, the control that shows it has an amber `?` after its name:
the top bar's **Sidekick** in the other views at the narrow size, and the pane's own
**Sidekick** tab with Todo or Bindings in front. The mark is part of that control and
takes cells kept free for it, so no tab moves when a question arrives or ends.
Activating the control shows the conversation with its form and gives the form no
focus. A saved earlier chat has neither the button nor the form.

The form is the same bounded form an entry's question is asked through: the
complete message, the fields in their declared order, the values they offer,
the conditional **Required** and what the last attempt was told was wrong. A reply
asks with [fields](#a-question-asked-with-fields), and Enter goes from each control to the next and on to **Submit to Sidekick**. It
looks like this at 120×30:

```text
  [S] ? Sidekick asks
    ┃ Which gate opens first?
    ┃
    ┃ gate  Required
    ┃ ○ east
    ┃ ◉ west
    ┃
    ┃                     Close   Submit to Sidekick
```

The heading is amber and bold. A thin, solid amber edge runs alongside every row of the form.
**Close** and **Submit to Sidekick** are at the right of the last row, which starts
with how many errors there are to fix. The message box, the queue and every
control of the tray stay where they are. **Stop Sidekick** is among them and is
not repeated in the form.

A form taller than the chat keeps its heading and its last row, and scrolls what is
between them with the wheel, the paging keys and focus. The last row then also says how many fields
are above or below, as in `↓ 2 more fields`. Moving to a field or a value brings it into
view with the error under it, so every field and both buttons are in reach at 72×20.

Only the control with focus takes keys. A click on a field or a value moves
focus to it. Tab goes from the fields to the buttons, and the arrows go between the two.
Escape inside the form, and **Close**, fold it to its heading and message and move
focus to **Answer Sidekick**. That keeps ordinary values and their errors, and clears
passwords and their errors. Going to another pane keeps the form as it is. A field
named `message` or `draft` edits the form and neither composer.

An answer the schema rejects leaves the question waiting with every value, puts each
error under its field and moves focus to the first field in error. A different
question starts with an empty form, because values typed for one question are not
an answer to another, and a question that ends takes its form with it. Focus that
was in the form then goes to the message box. None of this is in the location or in
any record: it is a fact about this process holding a suspended request, so a cold
reopen shows what the stopped process wrote and no live form at all.

An answer the schema accepts ends the question, is recorded once by the same
canonical operation that records an entry's, and reaches the reply that asked as
its own designated feedback. The chat then shows a summary where the question
was, read from that record, with nothing to focus or edit:

```text
  [S] ✓ You answered Sidekick
      Who opens the depot?
      driver Ada 7 · code: provided, hidden · gate west
```

Each value follows the name of its property in the answer. A password that was given
is `provided, hidden`, with nothing about its length. The typed value is in neither
the summary nor the record. A question that was stopped has no summary.

The two owners stay independent throughout: an entry may be asking at the same
moment, neither answer can be taken for the other, and Stop withdraws the Sidekick's
question — with no answer and no outcome — while the entry's stays waiting and
answerable.

When the Round and the Sidekick both wait, **Answer** is in the timeline and
**Answer Sidekick** with the Sidekick's controls, each with the same name and place
it has alone. Where the screen shows both panes, both forms can be open. The Round's
is in the Round pane and the Sidekick's stays in the chat, and each keeps
everything typed into it. **Answer**, **Answer Sidekick** or a click on a field or a
value moves the keys from one form to the other, and Escape closes only the one that
has them. The Round's drawer is not modal then, so the rest of the screen stays usable. At the
narrow size one view is on the screen at a time, with its own form. The Round's
question is a modal drawer there, as it is wherever the Sidekick asks nothing. Neither
question opens or takes focus because the other one ended. Answering, closing or
stopping either leaves the other waiting with everything typed into it.

The current Sidekick composer has one filled Configure button at the left of the
controls row immediately above the input. The button shows only the saved model
and effort, or the last confirmed settings when there is no saved request. It uses names
from the connected agent's offers when known, and IDs otherwise. With neither
setting, it identifies the agent. The idle loop and Send controls, or Stop
Sidekick, loop and Enqueue while working, stay grouped at the right. The button's
name is [shortened](#message-and-the-sidekick-tray) where they leave it too little room.

Configure takes rows from the conversation between the Sidekick tabs and
the tray divider. A divider forms its top edge. When a list fills the pane
at 72×20, the tabs' divider serves as that edge. The active tab keeps its
cyan underline (`#7fd3e8`) across its name. The form follows the tray
as the composer or queue changes size. The tray divider, queue, controls and
message stay visible. The tray's **Stop Sidekick** remains available while
working and is the only Stop for Configure.

**Agent**, **Model** and **Effort** are bold and left aligned. The editable
Agent value alone has a filled background (`#1c262d`). Its first text cell
is one cell inside the fill. The right edge of the fill lines up with the
right edge of Apply at every size. Type any agent name or alias.
Editing the name discards staged model and effort choices. Opening Configure
asks the connected agent for its offers when the read is available. A running
turn leaves the existing offers usable and shows no busy refusal. Reading
status, pending settings and provider refusals appear below the Agent field.

Keep both choice headings in place. Dim each heading with no choices beside
it when its list is unavailable. An empty or different agent has no lists.
Each model occupies one row, with its display name followed by its ID in an
aligned gray column. Fit long names and IDs with ellipses. Efforts belong
only to the selected model and wrap between choices. Both lists mark the
selection with `◉` and the other choices with `○`. An agent with no models
can be applied alone.

The row above the fixed buttons shows `↓ more` when content continues
below the visible list. It is blank at the end and whenever everything fits.
Resting buttons share the `#26343e` fill, including Close and Refresh.
Focus and amber actions retain their own fills. Disabling a button dims its
ink. The same controls stay usable without color.
**Refresh** sits at the left, **Close** then **Apply** at the right. Dim
Refresh when there is no current agent to query or the read would be refused.
Dim Apply for an empty name. For a different agent, **Start new chat** takes
Apply's place. Only while Sidekick is working, show
`This stops what Sidekick is doing now.` in amber under that changed name.

A saved request that differs from the provider's confirmation shows one
pending line naming the requested settings. Confirmation removes it. Refusal
shows the provider's reason and the last confirmed settings only if known.
Matched settings and edits not yet applied add no confirmation feedback.

Only one of these actions runs at a time, and each of them is one thing a
person asked for: while an inspection, an Apply or a replacement is running, a
message and another of those actions are both refused before anything is written
or asked of the agent, and the reason is said in the drawer that was pressed. A
preference Apply is the one action admitted beside a message already running,
because saving a preference is a record of this history rather than work the
conversation does.

Preference saving captures the active conversation and scalar settings before
any suspension. A save during first setup with no active conversation refuses
rather than waiting to attach itself to whichever setup wins. Saving reads no
provider handle or options and sends no turn.

After retaining a message or feedback and applying its acknowledgement, the
response reads the latest acknowledged preference for its own conversation
immediately before Prompt handoff. No suspension intervenes between that choice
and `prompt`; an unreadable preference refuses rather than falling back. A save
acknowledged before handoff belongs to that turn; one acknowledged after belongs
to the next.

The shared chat writer serializes physical append and in-memory publication as
one operation for messages, feedback, controls, canonical turn events and
preferences. Callers queue in arrival order. A cancelled waiter removes only
its own place; the current holder keeps ownership and transfers it directly to
the longest-waiting caller. The hold is never kept across a Prompt, evaluation,
question, entry completion, inspection or setup.

An agent that advertises more choices than the drawer can draw is read with the
wheel or Content paging keys. A choice below the window remains available;
nothing is dropped to make the list fit. The actions stay outside the window.

Apply saves and closes — the selection that asked for it, and only that one. A
drawer closed and deliberately opened again, or edited while an Apply was still
running, is a different selection, so an answer arriving late leaves it as it
is rather than closing it or applying itself to what is on the screen now. That
it holds the same model or the same effort does not make it the selection that
asked: a drawer reopened after a save is initialized from exactly what that
save asked with. Close discards what was chosen and not applied and
changes nothing — the list the agent gave is not a selection, so reopening
reuses it and shows the saved preference again. A failed Apply keeps every
choice and says why.

Escape closes Configure, and closing it means that one thing: the visible
Close control and Escape are two ways to ask for the same act, not two
meanings of it. Either way nothing is saved, no agent is asked, neither composer
is touched, a pending question keeps its own values, a preference already
acknowledged stays saved, and focus goes back to the control that opened the
drawer. A route drawer in front of Configure owns Escape while it is there: the
first one closes that drawer and exposes the Configure held underneath with
every choice still in it, and the next one closes Configure. A Configure that is
not the thing on the screen — behind another pane, another tab, or a drawer in
front of it — consumes no Escape at all. A saved model or effort is used by the *next* turn, which
is where an agent can actually be asked: saving asks nothing of it, stops
nothing, and leaves a turn already running on the settings it was given. A
setting left out asks for no change to it and resets nothing.

Entering a different agent is explicitly starting a new conversation, and the
control says so before it is pressed. The old chat and what it was with stay in
the history; the new conversation starts empty of them, and nothing of the old
agent's choices goes with it. A replacement that cannot be set up leaves the old
conversation active and its reason in the drawer.

Retry sends the selected failed request's saved text as a new message in the
same conversation. It leaves the composer and the recorded failed attempt
intact. When Sidekick is idle and the queue is held, Retry starts that request
directly. Waiting messages keep their order and their hold until Start Sidekick
or removal. Otherwise Retry uses ordinary guarded admission to the FIFO.

The failed entry keeps its Retry control after a later successful exchange.
A request whose acceptance cannot be established stays readable without a
Retry control, because the provider may already have it.

A conversation continues its own native history through the adapter this build
runs. What the Sidekick's provider first built a session under — those tools,
servers, permission settings and that system prompt — is written into the
conversation's own history before anything native can be created, and stays
there unchanged as the account of how the chat began. A later explicit message
is sent through today's adapter and today's Sidekick assembly to that same
native conversation, even when the adapter command or the configuration
differs. After a host Codex upgrade, the installed build must confirm the
original conversation on a live load before Sidekick uses it. The Sidekick's
own controls apply to every turn as it is built — no
provider tools, no MCP servers, strict permission routing and every native
permission request denied — and the turn's model and effort are applied and
read back before it is sent. Reopening asks for nothing. A resume, identity,
build or configuration the provider cannot actually perform fails that message
and leaves the chat, its turns and its history standing; nothing is created in
their place, and the person is told why rather than being given a new
conversation that looks like the old one.

One message does these things in this order: establish storage, resolve the
conversation, open it, deliver the orientation if this conversation has not been
oriented, write down what the person said, send one turn, and evaluate
what came back. Each step that can be read back is written before the work it
describes, so a process that stops in the middle leaves an account of what it
was doing. A fresh conversation is recorded as prepared before it is opened and
as activated only once setup succeeded; a failed setup is recorded as failed and
activates no replacement.

Which agent answers is the conversation's own, settled when it was opened and
never changed in place — so reopening continues a conversation under the agent
it was opened with, whatever this process was started with, and choosing a
different agent explicitly starts another conversation. The chat a person has
already read stays in front of them, and the new conversation records which
association it replaced. It becomes the one in use only once it is set up and
the agent has answered for itself; an agent that cannot be reached is refused in
its own words, leaving the conversation a person was in exactly where it was.
Nothing falls back to another agent, and making the change sends nothing.

Which model and effort it runs under is a request this history holds and the
next turn puts into effect, because a configuration can only be asked of an
agent on a turn. It is applied model first — effort levels belong to a model —
and read back, so a turn that happened ran under what was asked for. A model
the conversation's latest started turn that named one already ran under is not
asked again, and the last confirmed model remains known. An agent
that refuses the request leaves the turn unsent and says what it does offer, and
the request stays recorded: a Sidekick that quietly dropped it would answer as
something nobody chose. What a person chooses between is the agent's own answer,
read only when they ask for it, through a session the provider takes and gives
up again — so opening Configure costs no turn. A setting an agent does not offer
is reported as offering nothing, which is not the same as offering an empty list.

The orientation — the bootstrap, the derived guide index, the compact
description of the admitted response controls — travels with a turn when the
conversation has no canonically completed turn. The draft travels with every
turn, because it is the piece that changes. Exactly what was delivered is
retained, with a digest of those bytes, as a fact about that turn.

It travels again, once, when the orientation this build would give differs from
the orientation the conversation was last *given* — and given means delivered,
not offered. A reference record is written before the turn that carries it, so
by itself it says only what was meant to be sent; what establishes delivery is a
canonically completed turn whose retained input actually carried that text.
Neither half is enough alone: a record with no completed turn is an offer whose
fate is unknown, and a completed turn whose input carried something else is a
record about a different turn. An offer is reconciled rather than dropped: the
turn that owns it is the first completed turn recorded after it that was sent
exactly that text, so a delivery whose own marker never landed is still read off
the conversation. What cannot be matched that way stays unresolved — it is not
promoted to delivered and not discarded because the work that composed it is
over — and nothing resends it, because guessing whether a provider already
accepted a turn is the one thing that cannot be corrected afterwards. So a refresh whose turn fails is still owed by the next
explicit message, and the record it left stays readable without claiming to have
superseded anything. Nothing inside one run can
differ — the assets and the admitted ceiling are fixed for its lifetime — so the
case is a conversation continued by a later build, and the only honest way to
notice is to compare the digests retained against the ones current. A refresh
re-orients and nothing more: chapter bodies stay on demand, the ceiling is
unchanged, and no provider or admission policy widens. It is recorded like any
other orientation, so the turn after it carries none again.

A successful complete reply is evaluated as a root under the selection this
conversation's execution captured, through that execution, on a durable sequence
separate from the turn that produced it. Only the root's Output reaches the
person.

Nested declarations follow the ordinary source ownership, component-return and
capture rules of language §6.9. A declaration in an unexecuted branch still
hides surrounding documentation and can produce empty selected output. It does
not make that branch previewable or widen the response's component and effect
permissions.

The controls are captured once, when the conversation opens: each control the
REPL defines is published as a component answer under its own name and the
selection naming them is offered from the same installation, so canonical
capture resolves and seals them before any response exists and a response's
request states no table — only which evaluation it is, the bytes, and the
classes it may draw on. Two conversations are two captures, and a control a
reply names that the capture did not seal reaches no body. What is still each
response's own is where a control's pair is filed and which slot a Submit binds,
and that is given up only once the response's work and its cleanup have joined.

Live preview uses the canonical turn's optional snapshot-observation protocol
in `executable-mdx-spec.md`. Before a candidate leaves core, the originating
execution clears the accumulated source prefix through its authenticated
disclosure policy, so secrets split across pieces are checked together. A
finding or an absent, foreign or failed policy sends `null` once and withdraws
preview for the rest of that turn. This screen decision neither replaces the
pre-append gate nor serializes the scan failure as an Agent terminal.

The owner registers its response before handing over the request. Canonical
begin consumes that registration and returns the fresh opaque observation
object; every subsequent update belongs to that exact response/object pair.
Updates for stopped, replaced or already-answered registrations change nothing.

A provider turn that failed, was cancelled or stopped early runs no control at
all — it is source nobody finished writing — and nothing is written down for it.
A reply belongs to a turn the canonical journal says completed, and that
requirement holds: a record naming a reply for a turn that never completed
makes the history unreadable, which is the whole reason the requirement exists.
The account of a failed attempt is already retained, in the canonical record
that holds its status and whatever it streamed, and the chat shows it as the
incomplete attempt it is rather than as a reply. A failure takes its turn
ordinal and establishes neither a completed response nor a delivered
orientation, so the next explicit message continues the same conversation at the
next ordinal and is oriented again.

Only an explicit Output region is chat. A response that declared none still ran
its controls and still rendered its body — the chapter a read returned, the
receipt a Submit was given — and none of that is shown to the person: it is the
reply's own working rather than an answer anybody asked for.

A reply may also ask the person. The captured selection names `Elicit`, so a
reply may write canonical paired `<Elicit>` — the same component an entry
writes, with the same bounded form, the
same compiled schema, the same validated answer and the same durable record — it
is in the write class because asking is not reading, and paired because the
question is its content. The question belongs to the conversation rather than to
the entry: a reply's question and an entry's are two pending questions with two
answers, answering either leaves the other where it was, and Stop withdraws the
reply's without touching the entry's. A question this surface cannot draw is
refused before anybody is asked, and what the refusal says is which schemas it
accepts.

What the reply asked for comes back to it. Once the response has finished and
its scope has joined, the results are sent, in admission order, as one next turn
of the same conversation. Every control in the ceiling is included, writes as
well as reads: a reply that asked the root to fill the draft or admit an entry
has to be told what happened, or its next response is written against a guess,
and a reply that asked a question has to be told the answer. Canonical syntax
self-description is the one exception — its return is the reply's to render or
capture — and an ordinary component return is never intercepted.

A question's answer is retained the way every other operation's is: an intent
before anybody is asked and an outcome once they have answered. So a question
still waiting when a process stops is readable as an operation that began and
whose result nobody knows, and it is reported as that rather than re-asked or
given an answer nobody gave.

Each answer is in its own terms, read back from what was retained. The binding
map is the map itself, with no provenance or status put inside it. A filled
draft is acknowledged without echoing its source. An admitted submission
returns the [Submit receipt](#submit-receipts) after the exact entry joins its
teardown. A refusal names the reason without claiming an entry. An explicit
output read returns its selected window and continuation arguments pinned to
that entry.

### Workspace Search

Use `<REPL.Search query="error message" />` in a Sidekick response to find
text before you know its path or entry number. The query is a case-sensitive
literal of 1 to 160 Unicode code points on one line. `scope` is `"both"` by
default, which is files and entries. Use `"files"` for the launch project,
`"history"` for this REPL's acknowledged entries or `"chat"` for its
[saved Sidekick chats](#reading-saved-sidekick-chats).

In a Git worktree, file candidates are tracked files plus nonignored
untracked files below the launch project, with paths relative to that
project. Git applies standard ignore rules with the filesystem monitor
disabled. A confirmed non-worktree uses the project Glob. A Git discovery
or listing failure refuses file search. A provider without transformed
reads refuses file search even for an empty candidate set. Every
candidate still passes the provider’s text-read
access checks. Direct file reads use their own access checks independently
of enumeration. Search skips Git metadata, unreadable files and text
containing NUL. Both search and context
exclude Git metadata by authored path and resolved destination, including through
internal symlinks. Search and bounded file readers pass a transform in
their `readTextFile` request. The provider authorizes and reads the file before
applying that transform. It returns only the approved projection to the
enclosing control or authored effect, which owns retention. Search matches
inside that transform. A file with no eligible match skips disclosure detection.
The same complete text must pass the caller’s disclosure policy before a
match can contribute a result or establish a continuation. This can make a
query with a withheld match take longer than an absent query even when their
pages are identical. A fresh context open authorizes the read and clears the
complete current file before returning its window. A failed project listing
refuses a request that includes files. History uses the same
readable retained projection as entry inspection. It searches admitted source,
retained rendered output, retained command stdout and stderr, and saved
entry and Prompt failure messages. An unreadable history refuses the history
search. Unretained and withheld evidence supplies no searchable text.

The page is `{matches,next}`, with up to 20 non-overlapping occurrences.
Files come in path order, followed by entries in admission order and their
retained fields and records. Within each text, matches follow its original
order. Each match provides `source`, a one-based `line`, a zero-based Unicode
code point `offset`, an `excerpt` of at most 320 code points and a `ref`.
A file source names the current project path. A history source names an
absolute entry number, field and, where applicable, record marker. A chat
source names its `conversation`, `item`, `author` and `turn`.

Chat scope matches what people sent and what agents replied, in every saved
chat of this REPL. Chats come in the order they were opened, so a message saved
between two pages does not reorder the continuation. Control feedback and this
host's own status text are not matched. An unreadable chat history refuses the
search.

`next` is null at the end. Otherwise reuse its `query`, `scope` and `after`
on the next Search. A chat continuation used with another scope refuses, as does
another scope's continuation used with chat. The continuation advances within the last source and
recomputes against readable project files and retained evidence on each call.
File edits can move an occurrence across the saved offset. Search retains no
index or collection of future matches.

A match's `ref` gives a reader name and its arguments. Pass the complete
reference as the named reader's `request` in a follow-up response. File matches
use `REPL.File.Read`. Retained references use the corresponding
`REPL.Entry.Source`, `REPL.Entry.Output`, `REPL.Entry.Prompt` or
`REPL.Entry.Journal`. Each revalidates the selector and disclosure before
returning at most 640 code points from a search reference. Chat matches use
`REPL.Chat` on the same terms, and open the passage around the match. The reference never admits or resumes an
entry. A file open reads the currently authorized file and states whether it
changed since the search. `REPL.File.Read` also accepts a direct request
such as `{"path":"note.txt","lines":"38:46"}`.

### Reading saved Sidekick chats

A chat keeps the agent it was opened with, so changing agent starts another
chat and leaves the earlier one saved. `REPL.Chat` lets a reply read any saved
chat of its own REPL:

```xmd
<REPL.Chat />
<REPL.Chat conversation="chat-01" />
```

The first lists the chats as
`{chats,offset,limit,length,previous,next}`. Each row is
`{conversation,agent,current}`: the stable conversation ID, the agent the chat
was opened with and whether an explicit message would continue it. Rows are in
order of most recent activity, which is the position of the last record saved
for that chat. The history keeps no clock, and the list states no time. A setup
that never activated is not a chat and is not listed.

The second reads one chat as
`{conversation,agent,current,items,offset,limit,length,previous,next}`. Each
item is `{item,kind,author,turn,text,failure,withheld,more}`, in recorded order.
`item` is its position in the chat, counted as `offset` counts:

| `kind` | `author` | `text` |
| --- | --- | --- |
| `person` | `{kind:"person"}` | The exact message sent |
| `reply` | `{kind:"agent",agent}` | The Output that response rendered, with its `failure` if it failed |
| `incomplete` | `{kind:"agent",agent}` | What the turn streamed before it ended, with its `failure` |
| `feedback` | `{kind:"control"}` | The control results delivered to the turn that follows |
| `saved` | `{kind:"control"}` | This host's status for a completed turn that recorded no reply |

`agent` is the agent of that chat, whichever agent is reading. `turn` is null
where the history establishes none. An ID this REPL has no saved chat for
refuses, including the ID of another REPL's chat.

`offset` and `limit` count chats or items. A limit is a whole number from 1 to
20, and 20 is the default. As in the entry readers, a negative offset counts back
from the end, and `previous` and `next` are null or the complete arguments of
the read beside it. A transcript's arguments carry its `conversation`.

A page is also bounded by what its messages hold. Items join it while their
`text` and `failure` total at most 4096 code points, and `next` starts at the
first item left out. An item larger than that is a page by itself, with each of
the two cut at 4096 code points and `more` holding the request that reads the
rest of each one cut. `more` is otherwise empty.

`request` reads one window of one message. It takes a Search reference, a
request from `more`, or the `previous` or `next` of another window, by itself:

```ts
{ conversation: string; item: number; field: "text" | "failure"; offset: number; limit: number }
```

Here `offset` and `limit` count code points, and a limit is at most 4096. The
answer is `{source,field,text,offset,length,limit,previous,next}`. A reference
that names another reader, omits or adds a member, or names a chat, item, field
or offset this REPL's history does not hold refuses.

Each message is checked whole by the same disclosure policy as Search and the
entry references, before any part of it is returned. On a page, a message that
does not clear has null `text` and `failure` and `withheld: true`, and its
neighbours still read. A window of one refuses.

A read selects from the acknowledged chat history and performs nothing else. It
evaluates none of the XMD a chat holds, opens no conversation, prompts no agent
and admits, resumes or changes no entry. Its page is feedback, and `as` binds
the same page for `Query`:

```xmd
<REPL.Chat conversation="chat-01" as="page" />
<Output><Query value={page} yq={'[.items[] | select(.author.kind == "person") | .text]'} /></Output>
```

Listing, searching and reading an earlier exchange is how a new agent answers
for a decision it did not make. `REPL.Entry.Journal` reads the entry that
exchange names.

### Reading one entry

A reply reads one entry's saved evidence through four reads of its own, and
each of them answers with a page rather than with prose:

```xmd
<REPL.Entry.Source entry={22} offset={0} limit={4096} />
<REPL.Entry.Prompt entry={22} prompt={9} field="reply" />
<REPL.Entry.Output entry={22} />
<REPL.Entry.Journal entry={22} yq=".records" />
```

Source is the exact source that entry was admitted with. Prompt is one saved
agent turn's reply, request or complete failure message. Output is what the
entry printed. Journal queries the complete permitted value
`{entry,status,failure,prompts,records,execution}` before paging the query result. Its
optional `yq` defaults to `.`. Optional `maxBytes` is a positive safe integer byte
count, validated before Journal inspection. For example, request an intact large
diagnostic object with an 8 MiB response budget:

```xmd
<REPL.Entry.Journal entry={22} yq="." maxBytes={8388608} />
```

Each record carries `marker`, `type`, nullable
`name`, `position`, `prompt` and `agent`, its `status`, `exec`, and required nullable `promptError`,
`usage` and `recovery`. A supported
settled exec has `{exitCode,stdout?,stderr?}`; other records have `exec: null`.
Missing channels are absent members, retained empty channels are empty strings,
and timeout, cancellation or missing results invent no exit or complete output.
Protocol `ok`, a nonzero command exit and the enclosing failed entry remain
separate facts. Journal exposes no arbitrary result payload or provider data
beyond a Prompt's retained usage and recovery observation.

`recovery` is the saved Prompt's retained recovery observation,
`{kind, abandonedAcpSessionId}`, exactly as its acknowledged record holds it
under the [Prompt recovery diagnostics
contract](acp-client-spec.md#prompt-recovery-diagnostics), with a null
identifier kept null. A completed, failed or cancelled Prompt shows it when its
record retained one; every other record and a Prompt that retained none has
`recovery: null`, which is not proof that nothing was recovered. It is read only
from acknowledged records on explicit query: it adds no Prompt event, activity
row, default display or conversation text, and it is never folded into
`promptError`.

`usage` is the saved Prompt's provider-reported usage, `{readings,coverage}`,
exactly as its record retains them under the
[Prompt usage contract](acp-client-spec.md#prompt-usage): each reading keeps its
source, scope, counter and counters, and coverage keeps its limitations. An
omitted counter is unknown and stays distinct from a reported zero. A failed or
cancelled Prompt shows whatever its acknowledged record retained. A non-Prompt
record, and a Prompt whose record retained no usage, has `usage: null`, which is
unknown rather than zero. The record's request, message and session identities
and its build provenance are not exposed. Compare agents in one entry, including
Prompts that ran in parallel, by their own rows:

```xmd
<REPL.Entry.Journal entry={62}
yq={'[.records[] | select(.prompt != null) | {"prompt": .prompt, "agent": .agent, "usage": .usage}]'} />
```

`execution` is exactly this host's observation of the selected entry:

```ts
{
  joined: boolean | null;
  outcome: "completed" | "failed" | "interrupted" | null;
  error: { name: string; message: string } | null;
}
```

| Host observation | joined | outcome | error |
| --- | --- | --- | --- |
| Admitted work or owned cleanup is live | false | null | null |
| Exact task and cleanup joined successfully | true | completed | null |
| Clean explicit interruption and cleanup joined | true | interrupted | null |
| Actual execution, Stop or cleanup failure after join | true | failed | Disclosed name/message |
| No observation for this entry, including cold reading | null | null | null |

The retained `status` and `failure` keep their meanings. A joined fatal refusal
can have `status: "unfinished"` and `failure: null`; a successful Close followed
by cleanup failure can have `status: "completed"` beside failed execution.
Canonical failure precedence stays unchanged; an actual Stop or cleanup failure
outranks the interrupt request. A Close, last operation, absent question,
printing flag or Sidekick `busy` value never establishes join.

Only detached name/message cleared through the original entry's owned
`HostExecution.disclose` appears. The call uses the contextual `Execution.disclose`
chain, honoring replacements and outer Result transforms, then applies the
original execution's captured protected-input projection and scanner to the final
candidate. A later reader's policy cannot substitute for that owner; disabling
scanning still projects marked inputs. Before handle/policy readiness or after
revocation, clearance refuses without waiting. Unavailable or failed clearance supplies exactly
`{name:"Error",message:"Execution error details were withheld because disclosure checks could not complete."}`.
Joined remains true and outcome remains failed; that sentence describes
withholding rather than the original failure. Errors outside entry expansion,
such as outer entry cleanup, can lack clearance and use this form. A later
response's policy clears no earlier error. No unchecked text reaches the query
input, and no stack, cause, provider data or capability is exposed. The original
direct submitter can receive diagnostic text that this later Journal read must
withhold; that difference does not describe a different failure.

Observations belong to the selected admitted entry and the surviving session,
not the latest task or observing connection. Reading performs no join, Stop,
admission or recovery. An unfinished entry with joined failed execution permits
no successor and has no running task for Entry Stop. Inspect its Source and
Journal, preserve completed effects and explain the specific refusal. Blind
resend or reopening is not a demonstrated safe continuation: opening unfinished
execution can perform unrecorded work. Cold history keeps unknown execution,
even beside a completed terminal.

`promptError` contains exactly the selected saved Prompt error: required
`message`, optional `name` and `cause` strings, and optional `diagnostic` in
Core's saved-failure schema. Its turn is joined by marker within the selected
entry, independently of record position.

| Saved record | `promptError` |
| --- | --- |
| Non-Prompt record, including a failed command or root Close | `null` |
| Completed Prompt | `null` |
| Failed or cancelled Prompt with a saved error | The selected saved error object |
| Message-only failed Prompt | `{message: "Internal error"}`, with name/cause only if saved |
| Failed or cancelled Prompt without a saved error | `null` |

Empty messages and details stay empty; optional absent fields stay absent.
The entry-level `failure` string and numeric `prompt` keep their own meanings.

For example, find a failed command anywhere in the selected entry:

```xmd
<REPL.Entry.Journal entry={22} yq={'[.records[] | select(.type == "exec" and .exec.exitCode == 1)]'} />
```

Find failed Prompts anywhere in the entry, then inspect one returned Prompt
number without relying on record position:

```xmd
<REPL.Entry.Journal entry={22} yq={'[.records[] | select(.prompt != null and .status == "failed")]'} as="failures" />
<Output><Json value={failures} /></Output>
<REPL.Entry.Journal entry={22} yq={'.records[] | select(.prompt == 9) | .promptError'} as="failure" />
<Output><Json value={failure} /></Output>
```

The existing attachment CLI returns the same page for that selection:

```sh
xmd sidekick read --attach /absolute/private/attachment.json entry 22 journal --yq '.records[] | select(.prompt == 9) | .promptError'
```

Every successful Journal read has exactly `{value,next,prev,last}`. The value
may be any JSON type. Small complete results have null navigation. Explicit or
inherited `maxBytes` counts the complete compact UTF-8 JSON response, including
keys, punctuation, escaping and navigation. Private attachment framing consumes
none of that usable budget. Omission preserves the existing conservative bound.
Strings use at most 4096 code points; arrays use at most twenty items per page.
Smaller byte budgets shorten pages while those code-point and item maxima stay
separate units. Objects and indivisible items that exceed the applicable bound
refuse clearly without truncation and direct a narrower yq selection, such as a record's
`.exec.stdout`, `.exec.stderr` or `.promptError.diagnostic.acp.details`. No text
or record is cut before the query.
Zero or multiple top-level results, invalid expressions and non-JSON results
refuse through the existing query engine; null and false are valid answers.

Returned navigation is ordinary yq. Reuse it with the same positive entry
number. Each request recomputes current retained data and host observation; growth can shift pages.
Generated windows preserve the original query and finite range so later requests
can offer next, prev and last without retained inspection state. Navigation also
carries the applicable byte budget, so following it needs no repeated `maxBytes`.
An explicit later budget overrides inherited policy and governs all regenerated
navigation. A smaller override repages from the selected window's start when its
old slice no longer fits. Fresh ordinary queries keep the default when no budget
is supplied. The exact formatter shape is recognized through strict JSON and complete formatter equality;
edited or noncanonical queries keep ordinary evaluator semantics. A generated
window for another entry refuses. Journal takes no `offset` or `limit` props.

Both evaluations needed for a recognized generated Journal window use the same
captured complete input.

`entry` and `prompt` are nonzero whole numbers. A positive entry number is
immutable admission order counting from one, and a positive prompt number is a
saved turn's own sequence plus one rather than its position in the list, so two
turns that finished in the order their providers answered keep the numbers
their records state and a number no turn saved refuses rather than being
renumbered into its neighbour. Omitted and `-1` are the latest, and a further
negative counts back from it. Each selector resolves once, when the read
happens.

Source, Prompt and Output text windows count Unicode code points and default
to 4096 of them. Source and Prompt start at the
beginning. Output's omitted offset is the last window, which is what a reader
of output wants, and an explicit zero is the beginning, which omission cannot
express. A negative offset counts back from what is available and clamps there,
and a positive one past the end stays where it was asked for and answers with
an empty window. A limit is a positive whole number with no maximum of its own,
and what comes back is bounded by the evidence. Each of these three text pages carries `previous`
and `next`: either null, or the complete arguments of the read beside it, with
the entry and prompt stated as the numbers they resolved to, an absolute offset,
the limit that was asked for and the same Prompt field. A continuation followed
after another entry has been admitted therefore reads the entry it was about.

Text pages state the entry's status and, for a Prompt read, the turn's own
separately. Journal exposes those statuses in its complete query input. An entry is completed, failed, cancelled, running or unfinished; a
saved turn is completed, failed or cancelled, and a turn that returned
well-formed text and ended failed is failed. A turn that saved nothing for the
field being read answers `text: null` with no window either side of it, which
is a different answer from the empty string a turn that saved emptiness gives.
Evidence the history does not hold refuses, as does a zero, fractional or
out-of-range selector, an unknown field and a limit that is not a positive
whole number; a refusal is that operation's outcome and the response goes on.

Terminal evidence decides an entry's status even while the task that produced it
is still unwinding. Without one, the entry this process is executing is running
and any other is unfinished, so a cold reader of an interrupted history is told
it is unfinished rather than that it is still going. Output uses the retained
document result when one exists. Without one, a running entry uses text this
process has observed for that exact entry. A cancelled Close carries no document
result or retained output. For the entry admitted by a live Sidekick Send, that
Send's output reads may instead use the exact execution stream's final text
after the close value has been consumed and execution and entry cleanup have
joined. This live observation keeps the same entry, extent and pinned window
arguments and changes no retained terminal. Sidekick Stop ends that Send's live
access; later entry completion cannot restore it. Other cold and historical
readers gain no output from this exception and keep the existing empty-window
behavior when no output is available. Fatal persistence, Files, disclosure and
cleanup failures retain their existing outcome. These reads take the
acknowledged head whatever position, scope or tab the screen is on, and they
open no entry, resume none, wait for none, execute no source, reach no entry's
provider and change nothing they read.

A successful read answers with its page object. An ordinary `as` binds that
object, an uncaptured read renders nothing, and the page goes back to the
conversation as the read's own result either way — capturing one does not
switch its feedback off. Only an explicit Output region is chat, so a reply
that wants a page in front of the person composes one:

```xmd
<REPL.Entry.Prompt entry={22} prompt={9} as="turn" />
<Output><Json value={turn} /></Output>
```

#### Submit receipts

`<REPL.Submit />` reports the admitted entry key and its actual status
(`completed`, `failed` or `cancelled`). The receipt includes elapsed seconds
from the start of the entry after preflight through joined teardown, and the
total rendered output length in Unicode code points when available, including
zero for empty output. An admitted failure with no terminal has no known output
length. For a cancelled entry, the receipt counts the owning Send's final live
output observation when available. A cold read of that entry can still return
an empty window under the retention rules above.

A receipt includes the failure reason when available and a ready-to-use read
instruction pinned to the admitted entry number. A completed entry points to
`REPL.Entry.Output`. A failed or cancelled entry points to `REPL.Entry.Journal`.

With `as`, Submit binds an object with `entry`, `status`, `read` and, when
available, `durationSeconds`, `outputLength` and `failure`. Without `as`, it
renders readable receipt text. Designated feedback carries the readable
receipt in either case. Older status-only observations remain readable and omit
metrics they never recorded. A recovered reservation can establish admission
before a terminal is known. Its feedback reports admission and points to the
entry's journal. Only explicit output reads deliver entry output
to Sidekick. A response can pass either bound object as a whole to
`<Json value={binding} />`. Response expressions support bindings and JSON-like
composition. Property access and indexing require an ordinary entry.

These reads are of the validated journal projection and of this process's own
observed output, and of nothing else. They reach no provider session file, and
the retained publication, secret and persistence protections stand in front of
anything a page carries.

A page produced from the owning Send's final live observation is retained only through the read's existing control-outcome and feedback records and their existing disclosure and persistence gates. It is a saved observation of that read, not retained output on the cancelled entry. No additional cancellation payload, output record or record version is written.

These four are what a response reads an entry with. The single output read they
replaced is no longer one a reply may write, and a response that names it is
refused at admission like any other name the capture did not seal. What a chat
saved before the replacement holds still reads as what it was: its retained
observation comes back as the rendered window it was recorded as, under the
name that produced it, and nothing re-evaluates the record to show it.

One result is its own value, because one question has one answer — a binding map
delivered alone is the map, parseable as it stands, with no heading, fence or
envelope. Several each get a short heading naming the control that produced
them, and a value that was serialized is fenced there, in a fence longer than
any run of backticks inside it: it is sitting among other things now, and a
published string may hold a fence of its own. Canonical text beside it — a
chapter, the entry vocabulary, the environment snapshot — was never serialized
and keeps its own formatting.

A failure is its reason, and which failure it is matters. An operation that did
not happen is refused; an operation that answered with bad news answered. A
submission whose entry ran and failed produced that entry's receipt — the entry,
its reason and that entry's read instruction — and the receipt is the answer, so
it is never introduced as a refused submission. The two are told apart from the
retained facts, the intent that reserved the entry and the outcome that observed
its terminal status, rather than from the text that distinction chooses the
wording of. Nothing internal crosses — no correlation id, no order number, no
wrapper, no status word for something that worked. An ordinary failure of the
response goes back with them, so the reply can continue from what already
happened rather than repeating it, and the results that succeeded stay retained
and are not sent again.

In a session with an asset workspace, Sidekick can use
`<REPL.InspectImage path="…" />` to inspect an imported PNG. Use a path
relative to the session assets directory. Each response can inspect up to two
regular PNG files of at most 2 MiB each. The reader requires Files read
permission and refuses symbolic links. Each success retains the relative path and SHA-256
in the control outcome and adds the corresponding PNG to the next live
feedback prompt, in control order. Image bytes remain in the session assets
and the live request. Recovered feedback gives the retained references and
asks the agent to request the assets again if it needs to see them.

A Round permission delegated to Sidekick is not a Sidekick message. It never
enters the dispatch service, reserves no active cycle, appends no message and
waits behind nothing: it runs as one prompt in its own short-lived conversation
while the exchange that submitted the Round stays in its Submit. See
[Permission: a live request, and a retained audit](#permission-a-live-request-and-a-retained-audit).

One shared dispatch service owns a Sidekick message exchange through generation,
control evaluation, automatic feedback and joined cleanup. UI Send and Retry
preserve their existing input reduction and acknowledgement revisions. A dispatch
captures its caller's UI or attachment origin before spawning, reserves under the
same message/configuration admission policy at activation. Waiting work reserves
no active cycle and appends no message until it starts. The returned handle observes this exact
exchange. Dropping observation leaves the root-owned producer and reservation
intact; cancellation through an old completed handle reaches no later exchange.

Every saved message carries an opaque public ID and its origin beside the
conversation-scoped numeric `turn`, and a record missing either is unreadable
rather than assumed. A public message reference binds execution, conversation
and the acknowledged saved ID. External-origin messages preserve
unsent human composer text and held draft ownership; only a UI acknowledgement
clears its exact UI revision. External attribution appears in the existing chat.
Passive observation exposes current public state and subsequent changes without
another prompt or append. Its live terminal index is lost with the owning root;
retained history alone establishes no joined-cleanup result after process loss.

A failed follow-up makes the whole exchange fail even when an earlier turn
answered. Its safe error retains that earlier answer as partial evidence. A
preview, a successful first turn, idle state and a product verdict inside Output
are distinct from the final exchange result.

[Sidekick's loop](#sidekicks-loop) decides whether a Sidekick Send goes on after the
entry it submitted settles, by prompting with the result. The packaged loop does. Only an entry the Sidekick
submitted during Send is a round; a Draft Send is not, and a round is one admitted
entry rather than one provider turn. The evaluation the Sidekick invokes during Send
creates and owns the continuation, so nothing else watches entries and starts turns.

When that exact entry settles, the continuation carries the Submit receipt
and the results of any controls the response explicitly requested. When the loop
sends the result, the next eligible queued message goes first and another autonomous
round only after it, under the queue's own rules (#964). That message carries
the settled round's results and its request uses the
[live feedback exception](#live-feedback-exception). FIFO applies across
origins and the handoff leaves a held queue in place. When the loop does not send
the result, the round has finished and continuation ends at that point.
The receipt and control results remain retained without a delivery marker for
feedback that was not sent. The answer to a read-only control is
feedback of the same kind, so a loop that prompts once for each message sends neither.
A refused Submit creates no round.
Fatal storage, disclosure and cleanup failures keep their outcome, feedback
whose acceptance is unknown is never resent, and only explicit evaluated Output
becomes the Sidekick's chat. Submitted work appears beside its message as a
[round link](#round-links-and-current-prompt-status).

There are two Stops. The Draft's Stop is Entry Stop: it finishes the running
entry as interrupted, retains that outcome, and joins the entry's cleanup before
the next entry may be admitted. The stopped entry cannot be resumed as that
entry; what it completed stands and what it printed stays partial. Its
interrupted outcome reaches the Sidekick as the round's result, as any other
outcome does. Leaving with Exit is different and keeps its recovery: an entry Exit leaves
running stays unfinished, and reopening the history continues it.

The Sidekick's Stop ends the asking and nothing else. It is there while a reply
is generating and while the Sidekick's question is waiting, whether or not an
entry is running. It ends the current Send, the running loop and the continuation
that Send would have made, so stopping while a round runs lets that round finish and
starts nothing after it. The message **Start Sidekick** takes starts the loop again. Stop cancels the
generation in flight, the controls of the response being evaluated and the wait for an entry's
outcome, and it stops any turn that would have followed — and it returns only once all of
that has come down, so nobody is told their Sidekick stopped while it is still
writing to their history. Everything already done stands: the chat, the drafts,
the records, and an entry that was admitted, which belongs to the session and
runs on its own terms — and its later settlement starts nothing for the Send that
was stopped.

The boundary is the exact entry's durable admission, and nothing else stands in
for it. A passed validation, a taken slot, a live session and an allocated task
are all true before any entry exists: a task is started before the record that
gives its entry a position, and the execution installs its providers and
composes its envelope in between. A submission cancelled anywhere in that
interval withdraws its own request *and* cancels the startup it allocated,
joining it, so nothing can go on to admit an entry nobody is waiting for. Past
that acknowledgement the entry is the session's: cancelling a caller's wait is
not cancelling an entry, and the entry keeps running while its later completion
starts no turn.

A cancelled startup leaves nothing behind it — no admission, no terminal, no
settlement, and no entry for a later reading to find. The slot it held is free,
because there is no entry for anything to follow. An admitted entry holds the slot
until it has an outcome and its cleanup has joined: one left unfinished by Exit
or a lost process keeps holding it, and one finished by Entry Stop releases it
once its interrupted outcome is retained and its cleanup has joined. The Submit intent stands as what it is: a
reserved request whose result was never acknowledged, and no completion receipt
is manufactured for it. The history is re-read before Stop
answers, because the cycle was writing to it and its own reading never finished;
an intent with no outcome is what Stop leaves, and that is what a reopened or
refreshed view shows. Stopping when nothing is running does nothing at all:
Stop is not a way to discard a conversation.

A turn interrupted this way retains nothing of its own. The turn ordinal it
would have taken belongs to the open conversation rather than to the file, so a
later message takes the next one the conversation gives it; every claim this
host writes about what a turn carried is read back from that turn's canonical
record rather than from an ordinal predicted before it was sent.

A saved message carries a **message ID** of this host's own, written before its
turn and never rewritten. Which turn that message became is read from the
records for its own request — the message, then everything up to the next
message or feedback text in the same conversation — and a request whose records
hold no turn has none: unknown rather than unsent, because a turn whose record
never landed may well have been taken. The two numbers are never compared, and
their happening to agree establishes nothing. A reply belongs to the turn its
own records hold, so the chat stays in the order things were said even where a
message has no turn beside it and the message after it does.

A response has an identity of its own, which is neither of those numbers. It is
fixed before the response is shown or anything of it is written, and it is the
one name the response's live view, controls, root evaluation, outcome, Submit
and feedback all use. No two responses of a history share it: not an unfinished
response whose controls never answered, not a response an earlier build named
by number, and not the automatic turns that follow one message without a message
of their own. A control therefore holds a position no other response's control
holds, and a history that records two operations at one position is still
refused rather than read. A reopened history reads each identity back from the
records that carry it; nothing derives one from a message ID or a turn.

Which conversation a turn ran in is established by that turn's own record, so a
conversation whose mapping nothing acknowledged separately is still established
and a later process continues it where it was. When even that record did not
land, the provider's own retained account is what the next turn resolves to, and
the message nothing acknowledged is not sent again. A turn the provider says ran
somewhere else is retained as a turn that happened and is not published as this
conversation's reply: showing a person words from a conversation they have never
been in is the one answer that cannot be corrected later. The turn's own
operations do not run, nothing replaces the established association, and a
history that has come to name two conversations refuses to be continued at all
rather than choosing one.

An explicit message carries what an interrupted response of this conversation
actually did, when one is still unaccounted for: the operations that answered,
in the words each control answers in, and the question that was asked and never
answered, in the words it was asked in — in the order they happened, beside the
draft as it stands now and the person's own message. It is one ordinary turn
rather than an automatic recovery: nothing is filled again, nothing is asked
again, no answer or outcome is invented, and an old fill does not come back over
text a person has since typed. The account is carried once; a later message does
not repeat it.

A submission refused before it took a slot writes nothing down, because a
reservation that was never taken has no outcome to record — and it still reaches
the next turn, carried as the refusal it was, in the place in the order it
happened. It claims no entry and reserves nothing.

A response that asked for nothing and failed at nothing ends the exchange: the
next move is the person's. A turn the provider did not finish ends it too,
because a turn that produced nothing is not a reply to correct. A completed
turn whose reply secret detection withheld ends it without pausing: its record
establishes that the turn received what it was sent, so the feedback it carried
and the TODO changes the turn selected are delivered. Nothing from the reply is
saved or evaluated. A live preview may have shown a prefix the disclosure policy
cleared before the credential arrived; the finding withdraws that preview, as
the live preview rule under [Who owns what](#who-owns-what) states, and the chat
then shows the saved turn with this account. The next message from the composer continues the same native
conversation. A turn that names a native conversation other than the one this
chat established is not withheld: it keeps the refusal any other credential in
a record receives, records no completion and delivers nothing. One message may
take any number of turns: each one costs a provider turn, a response that asks
for nothing ends it, and a provider failure pauses. The one count is of
refusals. [The conversation loop](#the-conversation-loop) is the document that
decides each of these turns.

A response's program is checked whole before anything in it runs. A program
that fails the check is **refused**: nothing in it ran, and nothing is cut out
or run partway. The person's row reads `<agent> program refused: <reason>`,
where a program naming syntax this response may not write gives
`unknown syntax A, B, C` — every such name, decided only by which syntax is
admitted and never by guessing at what the agent meant. The agent is told
`Generated program was refused - nothing ran, because <reason>. Try again using
only syntax listed by <Syntax />.` Three refusals in a row end the turn: the
agent is told nothing more, and the row reads `<agent> failed to make progress.
Program refused 3 times in a row. Last failure was <reason>`. A program that
passes the check, and a message of the person's own, start the count again.
The saved reply records how many refusals in a row it makes, so a reopened chat
reads the same rows.

A program that passes the check and then stops while running has **failed**,
and the steps before the failure ran; it does not count toward the limit. The
row reads `<agent> program failed: <reason>`. The agent is told
`Last step did not finish because of <failure>, it executed up to line <N>.`,
where `<N>` is the line of the program on which the last step that finished
was written — each control's intent records that line — or, when no step
finished, `Last step did not finish because of <failure>, nothing executed
before it.` After that comes `Output produced by program that executed:` and
the results of its steps, when it has any.

A delivery is claimed before it is sent, claiming nothing, and established
afterwards against the turn that carried it: a completed turn whose canonical
input is exactly that text. An ordinal alone would count a delivery against
whatever turn happened to be in that position, and this host's own record of
having sent something is never what proves a turn took it.

A root that fails after it began rendering keeps what it rendered. The partial
text and whether the root declared an output region are the evaluator's own
answer, retained as they are rather than recomputed or blanked, and the controls
that ran before the failure stay retained while nothing after it runs. An
admission refusal rendered nothing, so nothing is reported about what it
rendered. A durability, Files, secret-policy or teardown failure keeps its own
classification and is not read as a root that rendered something.

Submit's intent is the one control pair the root writes rather than the control
wrapper. That intent binds the reservation it took, and the reservation does not
exist until the session's terms are established, the entry writer has settled
and the slot is held — all inside the work. An intent written before that would
bind nothing, and a response's history would hold two intents for one
submission.

Filling the shared draft starts nothing, and submitting is a separate request. A
fill is applied by the loop that owns the draft and the request waits for it, so
a submission after one reserves the text the fill put there, formatted. A fill
is never formatted, so a reply may write an unfinished document in successive
fills. A nonempty
Sidekick fill opens the Round editor without taking keyboard focus or changing
the unsent Message. An empty fill does not open a closed editor. While a person
has taken the draft over, a fill refuses and stays refused until they ask the
Sidekick for something.

A pause request is the root's, as process-local state on the exact reservation it
was made against; the session owns the entry task and the expansion controller,
and the controller stays absent until there is an admitted entry to pause. An
allocated task is busy, not admitted: offering a controller for one would let a
hold land on the import the entry's position comes from. Preparation never turns
Pause into something an idle or historical entry can be asked to do. The session
takes the request in the one synchronous transition that establishes its entry's
admission — the record is persisted and the work that would expand the body has
not resumed — rather than from a scheduled waiter, a frame, an acknowledgement or
whichever entry happens to be latest, and it takes it once. From that transition
on the controller owns the hold, Continue releases it, and an entry already
admitted keeps its own control when a submission behind it is refused.

An entry can also be admitted, hold the mode it was asked for, and then fail
before any boundary is crossed: its root metadata and document envelope are
composed in that interval. Cleanup belonging to the entry clears the mode before
a successor starts, without releasing a continuation nobody is standing in.

A burst of input is one frame but not one tree. Keys typed faster than the screen
draws arrive together, and an action that changes which controls are offered
mounts them before the next key of that burst is dispatched — otherwise the key
reaching for a control that has just appeared reaches whatever used to be there.
Nothing is drawn and no frame is acknowledged for it, and a pointer is still
resolved against the frame that published its coordinates.

### The conversation loop

An XMD document runs Sidekick's conversation. This is the whole packaged
document, `sidekick/loop.md`:

```xmd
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
```

The outer loop takes one message at a time and owns everything that message
leads to. The inner loop prompts once for each response. One execution of the
document serves every message of the session, in every conversation it holds. It
starts with the first message and not before: opening or reopening a session
starts nothing and writes nothing.

| Component | What it does | Result |
| --- | --- | --- |
| `<Sidekick.NextMessage>` | Waits for the next message the queue sends | The message's text |
| `<Prompt>` | Sends one turn and waits for the whole response | The response's program |
| `<Sidekick.Evaluate code={…}>` | Runs that program once and shows its Output in the chat | A `Result`: the text to send next, or `null` when nothing is owed |

When secret detection refuses a message, the message is neither saved nor sent,
and the document never receives it. A document that is waiting keeps waiting,
with everything it holds. A message sent from the message box stays there, and
the error says why.
When [Start Sidekick](#stop-and-start-sidekick) takes a waiting message past
feedback whose receipt is unknown, the refusal comes before the recovery decision
is saved: the message stays at the head of the queue and the hold gives the
reason.

The document has the components, project directory, access and mounts a Round of
this session has. `<Sidekick.NextMessage>` and `<Sidekick.Evaluate>` exist only
in this document. The public `<Evaluate>` is a different component and is
unchanged.

**Prompt.** A Prompt that names no session, and names no agent or names the
conversation's own, is the next turn of the active Sidekick conversation. It
runs under that conversation's model, effort, permissions and history, and its
response streams into the chat as it arrives. A Prompt with another agent, or
inside or naming a `<Session>`, resolves as it does in any document: it uses that
agent and session, it is not a turn of the Sidekick conversation, and it does not
stream into the chat. Its response can still be given to `<Sidekick.Evaluate>`,
whose Output then appears in the chat after the person's message.

The first Prompt after a message sends that message. A Prompt that contains the
text `<Sidekick.Evaluate>` returned delivers those results, with any images they
carry. A Prompt with other text is the document's own request: it is sent and
saved, and the chat shows no message for it.

A Prompt whose turn fails, is cancelled or runs past its `timeout` throws, with
or without `throwOnError`. Its partial text never reaches a later step, so no
part of an unfinished program runs. When secret detection withholds a response,
Prompt returns an empty string and the following `<Sidekick.Evaluate>` runs
nothing and returns `null`.

**Evaluate.** Each response runs once. `code` must be the whole text of a
response to this message that has not run yet, apart from surrounding whitespace.
Any other text is an error and runs nothing, even while another response is
waiting. The value is `null` when the response asked for nothing and after the third
refusal in a row. A document that does not prompt with a Round's result leaves that
Round with the person. When a message is
waiting as a Round finishes, the value is `null` and that message carries the
Round's result.

A Round that ran and failed is a completed step, so its receipt is an ordinary
value. A program that was refused, or that stopped while running, returns an
error. Its message is the correction the agent receives, including what already
ran.

**What the REPL keeps.** The document decides what to send and when to stop. The
REPL keeps the queue and its order, permission decisions, recovery, the limit on
refusals and the record of which inputs reached the agent. No document can turn
these off.

**Stopping and continuing.** Stop ends the turn or evaluation in progress and the
document with it. An admitted Round keeps running. An error the document does not
catch, including a failed Prompt, also ends it, and the message that was being
answered reports the error.

After a person's Stop, the next message is the one
[Start Sidekick](#stop-and-start-sidekick) takes from the queue.

The session's chat history records each run of the document: its exact source,
its journal and each point where it waited for a message. The next message, in
the same process or after reopening, continues the run from the last point where
it waited. Steps completed before that point are replayed, not run again, so a
setup step written before the outer loop runs once. Nothing after that point is
replayed or repeated. What the interrupted exchange did reaches the agent through
the existing recovery account. A new run starts when there is no run to continue,
when the last one [stopped before it sent its message](#a-loop-that-stops), when [the file](#the-file-in-use) holds another program, or when the saved run cannot
return to the point where it waited. A program never continues the journal of another
one: it starts with new bindings, and an interrupted message is not sent again.

**Change** and **Ask** in the Round editor send one request straight to Sidekick
and run none of the document's steps.

## Exclusions

- Two processes writing one execution is unsupported. There is no lease protocol;
  do not open the same location twice for writing. The hold on a checkout is a
  different thing: it says one entry at a time may mutate one repository, and it
  says nothing about who may write this execution's history.
- A retained local Git result does not authorize a pull request. The entry's
  own acknowledged publication admits retained pull-request work on the terms of
  [the pull-request contract](#the-pull-request-an-entry-opened-and-the-feedback-it-read).
  What an entry retains is `<Repository>` and `<Worktree>` selection, the file
  and directory work inside those checkouts and the one it was started in,
  `<Git.Add>`, `<Git.Switch>` and `<Git.Commit>` in them, the page each of
  `<Git.Files>`, `<Git.Changes>`, `<Git.Diff>`, `<Git.File>` and a `<Git.Commit
  ref>` read answered with,
  the branch `<Git.Push />` published, the pull request it opened and the feedback
  it read, and the issues it filed and read. A
  runtime that installs no repository provider — Node — refuses the Git
  components, the five reads and publication included, before any native
  operation or remote contact, while ordinary `<File>` and `<Dir>` work keeps
  working there.
- A read confers nothing. Nothing a page holds authorizes a mutation, a
  publication, a pull request or an Agent, and the opaque `cursor` a `next`
  carries is continuation data rather than permission: a follow-up read
  authenticates and routes on its own terms and then checks that the cursor
  describes the checkout it reached.
- A read is not a snapshot. One observation may run several Git commands against
  one private index copy and one pair of resolved commit ids, and that is as much
  as it promises: nothing locks the repository, watches it or compares every
  write that happened while it ran. What continuation checks is whether the
  *answer* changed, not whether the filesystem did.
- `<Issue>` is the same component here as under every other host: one
  implementation, the same props, forms and return contract, asking a semantic
  issue operation for its work. The `repl` command registers it as an ordinary
  default like every other command does; what an entry supplies is the policy
  beneath it, declared to that entry's own execution over the default — and a
  repository component of that name keeps its ordinary precedence over both.
  What such a component does not get is the identity an entry's own issue work
  is named by.
- Generated selection is unchanged. An admitted generated `<File>` read, write
  or `<File.Delete />` is retained exactly as an authored one is, because both
  cross the one document filesystem. `<Glob>` stays ordinary and is retained by
  nothing here, authored or generated. A generated `<Repository>`, `<Worktree>`
  or `<Dir>` refuses before any provider is asked.
- Nothing inventories the managed root. There is no listing of the checkouts an
  entry or a session has selected, no snapshot of their contents, and no
  restoration pass; a managed checkout is somebody's work and nothing here
  deletes one.
- Continuing an entry is explicit. Returning to the live head starts the one
  unfinished entry, once; a frozen position starts nothing at all.
- A continuation does not reconcile what is on disk. Nothing compares a saved
  file result with the filesystem, reports a difference or offers to repair one
  — if what you are looking at is not what you expected, that is for you to
  read and act on. An issue is the one exception, and it is the provider's
  rather than this command's: an interrupted upsert presents the key it used
  the first time, and the tracker answers with the issue it already filed under
  that mark.
- `xmd repl` takes one optional location, the five Agent options above,
  `--sidekick-agent` and `--sidekick-loop`. It renders no file and takes no document reference.
- `<Session.Launch>` is unavailable. This command has no terminal to give away —
  it is using it — so a document that reaches for a native agent UI refuses
  through the established missing-launcher contract, starts no foreground
  process, and leaves terminal ownership and restoration with the REPL.
- There is no browser elicitation and no readline permission handling. A question
  is answered in the drawer and a permission request in the surface, or not at
  all.
- The REPL runs where a terminal is: it is not available over a pipe, and help
  acquires no terminal or filesystem capability. Whether there is a terminal is
  settled before a history exists, so a piped invocation leaves nothing behind.
- A location is resolved against the retained history before anything replays. A
  route naming a scope or a drawer the file does not hold is refused without the
  execution being started, so a typo cannot cause a record.
- A waiting question's drawer cannot be reopened from a URL. A Journal records
  answers, never a question that is still waiting, so no history can establish
  that drawer — it exists only while the process holding the question is running.
  A location carrying one is refused before anything replays.
