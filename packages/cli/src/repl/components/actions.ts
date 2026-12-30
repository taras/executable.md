import type { TabInput } from "../tabs.ts";
/**
 * Everything this product can be asked to do.
 *
 * Closed, and the only vocabulary that crosses from the component tree to the
 * root. A component turns a normalized key, a piece of text or a pointer into
 * one of these; the root is the only thing that decides what any of them changes.
 * Nothing below the root holds the session, the repository, the route or a host
 * operation, so a component cannot act — it can only ask.
 *
 * Every member says what was asked for and names the thing it was asked about.
 * None of them carries a model object, because the root already has the model
 * and a component's copy of one could be a frame out of date.
 */

import type { ReplCaret } from "../caret.ts";

import type { ReplBindingsView, ReplOpenableDrawer, ReplPane, ReplSurface } from "../route.ts";

/** The keys a field keeps for its own caret. */
export type ReplCaretKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight" | "Home" | "End";

export type ReplFieldPurpose =
  | "sidekick-tab"
  | "draft"
  | "document"
  | "document-ask"
  | "message"
  | "answer"
  | "sidekick-answer"
  | "configure-agent";

export type ReplAction =
  | { readonly kind: "start-new-chat"; readonly conversation: string; readonly decision: string }
  | {
      readonly kind: "use-saved-recovery";
      readonly conversation: string;
      readonly decision: string;
    }
  | { readonly kind: "recovery-reference"; readonly accept: boolean; readonly reference: string }
  | { readonly kind: "select-sidekick-tab"; readonly tab: string }
  | { readonly kind: "sidekick-tab-input"; readonly tab: string; readonly input: TabInput }
  | { readonly kind: "viewport-wheel"; readonly window: string; readonly direction: "up" | "down" }
  | {
      readonly kind: "reading-key";
      readonly reading: "selected" | "source" | "chat" | "asking" | "drawer" | "empty";
      readonly key: "ArrowUp" | "ArrowDown" | "PageUp" | "PageDown" | "Home" | "End";
    }
  | { readonly kind: "noop" }
  | { readonly kind: "open-round-draft" }
  /** Show the open document in the Round pane, leaving the draft and the Round as they are. */
  | { readonly kind: "open-document" }
  /** Use one of the open document's own controls, drawn for the text this names. */
  | { readonly kind: "document-control"; readonly control: string; readonly loaded: number }
  /** Copy the canonical deep link for the open document or its current source line. */
  | {
      readonly kind: "copy-document-location";
      readonly target: "document" | "line";
      readonly loaded: number;
    }
  /** Indent the open draft, changing nothing when it is unfinished or already indented. */
  | { readonly kind: "format-draft" }
  /** Put back the draft, caret and window the last Format replaced. */
  | { readonly kind: "undo-format" }
  | { readonly kind: "close-round-draft" }
  | { readonly kind: "confirm-discard" }
  /** Answer the draft's discard question by keeping the draft as it is. */
  | { readonly kind: "cancel-discard" }
  | { readonly kind: "retry-restore" }
  | { readonly kind: "show-restore-error" }
  | { readonly kind: "close-error-details" }
  /**
   * Text for one named field, or for the entry draft when it names none.
   *
   * The name travels with the text because focus belongs to the mounted tree
   * and this vocabulary does not: a control that emitted bare text would have
   * its characters delivered to whichever field the application last recorded,
   * which is not necessarily the one under the cursor. Mounted fields also
   * name their purpose and question so expiry cannot redirect an edit.
   */
  | {
      readonly kind: "type";
      readonly text: string;
      readonly field?: string;
      readonly purpose?: ReplFieldPurpose;
      readonly question?: string;
    }
  /** Remove the grapheme before the caret in one named field, or the draft. */
  | {
      readonly kind: "erase";
      readonly field?: string;
      readonly purpose?: ReplFieldPurpose;
      readonly question?: string;
    }
  /** Copy the selected text of one named field, or the draft. */
  | {
      readonly kind: "copy-selection";
      readonly field?: string;
      readonly purpose?: ReplFieldPurpose;
      readonly question?: string;
    }
  /**
   * A caret key pressed in one named field, or in the draft when it names none.
   *
   * Handled by the field so the arrow stays in it rather than becoming
   * navigation. Its measured rows determine the requested value position.
   */
  | {
      readonly kind: "move-caret";
      readonly key: ReplCaretKey;
      /** Keep the selection's other end where it is, or start one at the caret. */
      readonly extend?: true;
      readonly purpose?: ReplFieldPurpose;
      readonly question?: string;
      readonly field?: string;
      readonly caret?: ReplCaret;
    }
  /**
   * Bring one row of a windowed list into view and give it focus.
   *
   * Asked by the row whose logical neighbour the window is not showing, when an
   * arrow names that neighbour. Moving focus is all it does: nothing is
   * selected, and the window moves only as far as showing that row takes.
   */
  | { readonly kind: "reveal"; readonly key: string }
  /** Admit the draft as this execution's next entry. */
  | { readonly kind: "submit" }
  /**
   * Ask the Sidekick for what the message box holds.
   *
   * Its own member rather than `submit`, because the two destinations are two
   * things: Run admits a document as an entry, and this sends a message to a
   * conversation. One action meaning either would be decided by whichever text
   * the reducer happened to look at.
   */
  | { readonly kind: "send-message" }
  /**
   * Control-C in the focused message box.
   *
   * Clears what the box holds, or leaves when it holds nothing. The root
   * decides which from the message it holds now, because a description drawn
   * before the rest of a burst can still show text the person already cleared.
   */
  | { readonly kind: "interrupt-message" }
  /**
   * Stop whatever the Sidekick is doing.
   *
   * Only the Sidekick. An entry it already admitted belongs to the session and
   * goes on running, and leaving the command is `exit` — a control that meant
   * all three would be three decisions behind one key.
   */
  /** Open the loop Sidekick runs, in the document editor. */
  | { readonly kind: "open-loop" }
  /** Start the stopped loop again. */
  | { readonly kind: "retry-loop" }
  | { readonly kind: "toggle-usage" }
  /** Open the details under the XMD REPL button. */
  | { readonly kind: "open-details" }
  /** Show the destination before or after the one showing. */
  | { readonly kind: "travel"; readonly direction: "back" | "forward" }
  | { readonly kind: "close-details" }
  | { readonly kind: "stop-sidekick" }
  | { readonly kind: "remove-sidekick-message"; readonly message: string }
  | { readonly kind: "resume-sidekick-queue" }
  /**
   * Stop this exact entry's execution, and join everything it owned.
   *
   * Only that entry, and only the one this frame drew the control against: a
   * press that arrives after it has finished, or from a frozen reading of an
   * older one, names an entry the session is no longer running and stops
   * nothing. It carries no record and no outcome — what a stopped entry
   * retains is the root's to write, through the journal that root owns.
   */
  | { readonly kind: "stop-entry"; readonly entry: string }
  /**
   * Browse the page of History's Round numbers that holds `anchor`, and move
   * focus to `focus`. The reading stays as it is.
   */
  | { readonly kind: "history-page"; readonly anchor: number; readonly focus: string }
  /** Read this Round's Source from History. */
  | { readonly kind: "history-round"; readonly entry: string; readonly order: number }
  | { readonly kind: "select-surface"; readonly surface: ReplSurface }
  /**
   * Read one of the two right-hand panes.
   *
   * One member for both, because they are one choice: activating the Sidekick
   * selects it as the reading as well, and activating Bindings puts the saved
   * surface back. Two actions would be two places deciding one rule.
   */
  | { readonly kind: "select-pane"; readonly pane: ReplPane }
  | {
      readonly kind: "read-round";
      readonly tab: "source" | "output";
      readonly entry: string;
      readonly origin?: string;
    }
  /** Read the selected entry's Input or its Output in the Bindings pane. */
  | { readonly kind: "select-bindings-view"; readonly view: ReplBindingsView }
  /** Select a structural scope by its key path, outermost first. */
  | {
      readonly kind: "select-scope";
      readonly occurrence?: string;
      readonly scopes: readonly string[];
      readonly revealEntries?: true;
      readonly fromReceipt?: true;
    }
  | { readonly kind: "open-drawer"; readonly drawer: ReplOpenableDrawer }
  | {
      readonly kind: "inspect-sidekick";
      readonly target: "feedback" | "exchange" | "person";
      readonly key: string;
      /** The receipt tab a row under a Round opens on, where it is not Output. */
      readonly tab?: "source";
      /** The Round, among the receipt's linked ones, whose row opened it. */
      readonly entry?: string;
      /** The chat row that opened it, which Escape returns to. */
      readonly origin?: string;
    }
  | { readonly kind: "inspect-saved-turn"; readonly turn: number | null }
  | { readonly kind: "read-receipt"; readonly tab: "source" | "output" }
  | { readonly kind: "receipt-back" }
  | { readonly kind: "receipt-packet" }
  | { readonly kind: "next-receipt-link"; readonly entry: string }
  /** Close the innermost open drawer. Never an answer to anything. */
  | { readonly kind: "return-conversation" }
  | {
      readonly kind: "inspect-round-event";
      readonly marker: string;
      readonly role: "prompt" | "reply";
      readonly origin: string;
    }
  | { readonly kind: "close-drawer" }
  /** Freeze the view at one history position. */
  | { readonly kind: "select-marker"; readonly marker: string }
  /**
   * Return to the Journal head.
   *
   * From Live, carrying the head's newest Round, so the reading it opens is
   * that Round's even when the view it was pressed in is a prefix that ends
   * earlier. Without it, the reading is kept.
   */
  | {
      readonly kind: "go-live";
      readonly round?: {
        readonly entry: string;
        readonly order: number;
        readonly settled: boolean;
      };
    }
  | { readonly kind: "pause" }
  | { readonly kind: "continue" }
  /** Answer the question waiting right now, from the form as it stands. */
  | { readonly kind: "answer" }
  /**
   * Open the Sidekick's own question, which this key names.
   *
   * The key travels because the question it names is the only one this opens:
   * a reply may finish and ask again while somebody is reaching for the
   * control, and an opener that meant "whatever is pending" would open a
   * different question from the one it was drawn for.
   */
  | { readonly kind: "open-sidekick-question"; readonly question: string }
  /** Hide the Sidekick's question form, leaving the question pending. */
  | { readonly kind: "close-sidekick-question" }
  /** Give one field of the Sidekick's own form the focus text acts on. */
  | {
      readonly kind: "select-sidekick-field";
      readonly question: string;
      readonly field: string;
    }
  /** Put one offered value into one field of the Sidekick's own form. */
  | {
      readonly kind: "choose-sidekick";
      readonly question: string;
      readonly field: string;
      readonly option: string;
      /** The control to go on to, in an authored form. */
      readonly next?: string;
    }
  /** Answer the Sidekick's own question this key names, from its form. */
  | { readonly kind: "answer-sidekick"; readonly question: string }
  /**
   * Open Configure for this conversation, inspecting what its agent offers.
   *
   * The conversation travels because the choices belong to it: a drawer opened
   * for one conversation cannot be applied to another, and a reply that
   * finished and started a new one while somebody was reaching for this
   * control would otherwise be configured by it.
   */
  | { readonly kind: "open-configure"; readonly conversation: string | undefined }
  /** Ask the agent again for what it offers, explicitly. */
  | { readonly kind: "refresh-configure" }
  /** Hide Configure, discarding whatever was chosen and not applied. */
  | { readonly kind: "close-configure" }
  /** Choose one model, by the exact id the provider named. */
  | { readonly kind: "choose-model"; readonly model: string }
  /** Choose one effort level, which belongs to the model chosen now. */
  | { readonly kind: "choose-effort"; readonly effort: string }
  /** Give the agent-name field the focus text and Backspace act on. */
  | { readonly kind: "name-agent" }
  /** Save what Configure holds: a preference, or a replacement conversation. */
  | { readonly kind: "apply-configure" }
  /**
   * Send the saved failed request this names again, as a new message.
   *
   * Its conversation and message id, because that is what names one saved
   * request: the text is not evidence of which one, and two requests may read
   * identically.
   */
  | {
      readonly kind: "retry-message";
      readonly conversation: string;
      readonly message: number;
    }
  /** Give this form field the focus that text and Backspace act on. */
  | { readonly kind: "select-field"; readonly field: string }
  /** Put one offered value into one field, and move focus to `next` where it names a control. */
  | {
      readonly kind: "choose";
      readonly field: string;
      readonly option: string;
      readonly next?: string;
    }
  /**
   * Move the read-only message region by whole lines.
   *
   * A delta rather than a position, because the control that emits it knows
   * which way it points and nothing else: how far the region can go is the
   * frame's to decide, and clamping belongs where the height is known.
   */
  | { readonly kind: "scroll"; readonly delta: number }
  /**
   * Move the Sidekick question form's own window by whole lines.
   *
   * Its own member for the same reason `scroll-sessions` is: the two question
   * forms have two windows and two offsets, and one action meaning either would
   * move whichever the reducer guessed.
   */
  | { readonly kind: "scroll-sidekick-question"; readonly delta: number }
  /**
   * Move Configure's own window by whole lines.
   *
   * Its own member for the same reason the question form's is: Configure is a
   * pane-local drawer with a window of its own, and an agent that advertises
   * more choices than it can draw has choices only scrolling can reach.
   */
  | { readonly kind: "scroll-configure"; readonly delta: number }
  /**
   * Move the Sessions reading by whole rows.
   *
   * Its own member rather than `scroll`, because the two windows are open at
   * once: a drawer scrolls the question it is asking while the reading behind it
   * keeps the row somebody left it on, and one action meaning either would move
   * whichever the reducer guessed.
   */
  | { readonly kind: "scroll-sessions"; readonly delta: number }
  /**
   * Move the Entries catalog by whole rows.
   *
   * Its own member for the same reason `scroll-sessions` is: a wide frame has
   * both readings open at once, and one action meaning either would move
   * whichever the reducer guessed rather than the list the control belongs to.
   */
  | { readonly kind: "scroll-entries"; readonly delta: number }
  /**
   * Move the entry reading by whole rows.
   *
   * Its own member for the same reason the other two are: the transcript's
   * reading, the catalog and a drawer's question can all be open at once, and
   * one action meaning whichever the reducer guessed would move a region the
   * reader was not pointing at. `side` names Source while it is drawn beside
   * Output; otherwise the action moves the one reading the Round pane shows.
   */
  | { readonly kind: "scroll-reading"; readonly delta: number; readonly side?: "source" }
  /** Move the Bindings pane's window over the selected scope's values. */
  | { readonly kind: "scroll-bindings"; readonly delta: number }
  /**
   * Open the chat that holds this saved Sidekick turn, and bring it into view.
   *
   * Its chat and its canonical ordinal, because that is what names one saved
   * turn: a title is not evidence of which one, and two turns may read
   * identically. It selects a *reading*, so it starts nothing, sends nothing
   * and changes no conversation anybody may continue.
   */
  | {
      readonly kind: "read-sidekick-turn";
      readonly conversation: string;
      /**
       * Its canonical ordinal, or none for work no record holds yet.
       *
       * None still opens the chat — that is where the turn is — and brings
       * nothing into view, because there is no saved row to bring. A predicted
       * ordinal would be a statement about whichever turn this conversation
       * happened to be on.
       */
      readonly turn: number | undefined;
    }
  /**
   * Stop reading a saved chat and go back to the current one.
   *
   * Only the selector: the Sidekick stays the selected reading, the saved
   * surface, the entry, the filter and the history position are untouched, and
   * the current message draft comes back exactly as it was.
   */
  | { readonly kind: "read-current-chat" }
  /**
   * Move the Sidekick's chat by whole rows.
   *
   * Its own member for the same reason `scroll-sessions` is: a wide frame has
   * the Sessions reading and a chat open at once, and one action meaning either
   * would move whichever the reducer guessed.
   */
  | { readonly kind: "scroll-sidekick"; readonly delta: number }
  | { readonly kind: "jump-to-latest" }
  /**
   * Show only the conversation this provider session key names.
   *
   * The key and nothing else: which turns that is, and whether the key still
   * names a conversation at all, is the root's to resolve against the reading it
   * holds.
   */
  | { readonly kind: "select-session"; readonly session: string; readonly fromKey?: string }
  /** Show every conversation again. Distinct from selecting one, so it cannot be a key nobody has. */
  | { readonly kind: "all-sessions" }
  /** Switch between the peer Sessions and Transcript tabs. */
  | { readonly kind: "select-conversation-tab"; readonly tab: "sessions" | "transcript" }
  /** Fold the Sessions and Transcript column away, leaving its tabs as buttons in the top bar. */
  | { readonly kind: "fold-sessions" }
  /** Bring that column back on one of its tabs, with focus in it. */
  | { readonly kind: "open-sessions"; readonly tab: "sessions" | "transcript" }
  /** Open a Round's Output in the shared Source/Output reader from a Round divider. */
  | { readonly kind: "open-round-output"; readonly entry: string; readonly fromKey?: string }
  /** Open a recorded Transcript event for inspection in the center pane or owning Round. */
  | {
      readonly kind: "inspect-transcript-event";
      readonly turnKey: string;
      readonly entry: string;
      readonly marker?: string;
      readonly fromKey: string;
    }
  /** Return from a conversation-opened Round or event inspection to the originating tab, filter, focus and row. */
  | { readonly kind: "return-from-conversation" }
  /** Jump the Transcript feed to the newest message and resume following arrivals. */
  | { readonly kind: "jump-transcript-latest" }
  /**
   * Show the Transcript's conversation choices, or put them away again.
   *
   * Presentation and nothing else: it starts no provider, writes no record and
   * changes no filter. Closing the choices leaves whichever conversation is
   * chosen exactly as it stands, because dismissing a chooser is not a choice.
   */
  | { readonly kind: "conversation-tab"; readonly tab: "sessions" | "transcript" }
  /** Open the drawer over the one pending permission request this key names. */
  | {
      readonly kind: "select-permission";
      readonly request: string;
      /** Whether the Round editor comes back once the request is over. */
      readonly draft?: true;
    }
  /** Answer the selected request with one option the provider offered. */
  | {
      readonly kind: "choose-permission";
      readonly request: string;
      readonly option: string;
    }
  /** Deny a selected request whose provider offered no reject choice. */
  | { readonly kind: "deny-permission"; readonly request: string }
  /** Hide the selected request while it is still pending. */
  | { readonly kind: "dismiss-permission"; readonly request: string }
  /**
   * Ask the Sidekick to decide this one pending request.
   *
   * Bound to the exact request key, the Round entry that is asking and the
   * Sidekick reply whose Submit admitted it.
   */
  | {
      readonly kind: "delegate-permission";
      readonly request: string;
      readonly entry: string;
      readonly message: string;
    }
  /**
   * Leave the REPL.
   *
   * Lifecycle and nothing else. It is not an answer to a question, a decision
   * about a permission request or an outcome for an entry: a person who is
   * finished with a terminal has not said yes, no, or cancelled to anything that
   * was waiting, and a command that recorded one of those on their behalf would
   * be inventing a decision nobody made.
   */
  | { readonly kind: "exit" };
