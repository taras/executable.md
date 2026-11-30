# Writing a Sidekick tab

Return `repl.tabs` from a selected Plugin to put live content above the shared
Sidekick Message composer. Import the definition helper and types from
`@executablemd/cli/api`. This example adds a counter that keeps its value when
the person changes tabs.

```ts
import { defineReplTab, type ReplPluginInstallation } from "@executablemd/cli/api";
import { Plugin } from "@executablemd/core/api";
import { createSignal, Ok, type Operation } from "effection";

const counter = defineReplTab<null, number, "increment", number, number>({
  id: "counter",
  decodeAction(data) {
    return data === "increment" ? data : undefined;
  },
  *open() {
    return {
      initial: 0,
      current: () => null,
      changes: createSignal<void, never>(),
      *perform(value) {
        return Ok(value);
      },
    };
  },
  label: () => "Counter",
  view(_model, count) {
    return [{
      kind: "row",
      key: "increment",
      runs: [{ text: `Count ${count}`, token: "source" }],
      on: { activate: "increment", space: "increment" },
    }];
  },
  update(count, event) {
    if (event.kind === "completed" && event.result.ok) {
      return { state: event.result.value };
    }
    return event.kind === "action"
      ? { state: count, intent: count + 1 }
      : { state: count };
  },
});

export default Plugin({
  name: "Counter",
  *install(): Operation<ReplPluginInstallation> {
    return { repl: { tabs: [counter] } };
  },
});
```

Use the workspace received by `open({ workspace })` to acquire the source in the
logical session's Effection scope. Use `changes` to signal a new immutable
snapshot and read it through `current()`. Keep the same model reference until
it changes. The host opens the tab after your Plugin's initializer and joins
pending work and subscriptions when the session ends.

Return parts in display order. A row supplies text runs, an optional role and
optional Enter and Space bindings. A list supplies keyed items, optional
trailing controls and optional up/down boundary actions. Give each trailing
control a name and label once on the list, then supply the intended actions by
name on each item. A field supplies a prompt, value, optional caret, submit
action and optional cancel action. Its edit event gives you the updated caret,
including its value. Keep part keys unique across the body and item keys
unique within the list. A body can contain one list.

Decode detachable action data before using it in `update(state, event, model)`.
Use the item key in an item action to locate the corresponding model item.
Keep `label`, `view` and `update` synchronous and pure. Reuse the same state
reference when nothing changed and the same list part when an edit changes
only a field. The session executes an optional intent with `perform` and sends
its Effection result back as a `completed` event. Apply the completion with the
latest model and return state, an optional refusal or `clearRefusal: true`,
and an optional reveal for the header, part or item.

The host fits, scrolls and mounts the body. Keep row, field and item descriptions
independent of terminal size, focus and scroll position.

[REPL specification](../../specs/repl-spec.md#selected-plugin-session-services)
