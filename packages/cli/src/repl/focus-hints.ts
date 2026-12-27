import { close, fixed, open, text } from "../../generated/tty/mod.js";
import type { Op } from "../../generated/tty/mod.js";
import { flatten } from "./layout.ts";
import type { ReplBounds, ReplBox, ReplBoxProps } from "./layout.ts";
import { BOLD, REPL_PALETTE, terminalColour } from "./presentation-style.ts";
import type { ReplMeasured } from "./renderer.ts";
import type { ReplRoute } from "./route.ts";
import type { ReplTerminalSize } from "./terminal.ts";

export type ReplFocusHint =
  | string
  | undefined
  | {
      readonly label: string;
      readonly anchor: string;
      readonly route?: string;
    };

export function focusRouteHint(route: ReplRoute, narrow: boolean): string {
  if (!narrow) {
    return "opens the Sidekick tab";
  }
  if (route.view === "sidekick") {
    return "opens Sidekick";
  }
  return route.surface === "sessions" ? "opens Sessions" : "opens Rounds";
}

const BADGE_WIDTH = 3;
const BADGE_COLOUR = terminalColour(REPL_PALETTE.focusHint);
const BADGE_INK = terminalColour(REPL_PALETTE.applicationSurface);
const PANEL_INK = terminalColour(REPL_PALETTE.output);
const PANEL_COLOUR = terminalColour(REPL_PALETTE.drawerSurface);

interface RowText {
  readonly key: string;
  readonly x: number;
  readonly y: number;
  readonly end: number;
}

function floating(x: number, y: number): ReplBoxProps["floating"] {
  return { attachTo: "root", x, y, zIndex: 5, pointerCaptureMode: "passthrough" };
}

function badge(digit: string): Op {
  return text(` ${digit} `, { color: BADGE_INK, bg: BADGE_COLOUR, attrs: BOLD });
}

function rowText(box: ReplBox, measured: ReplMeasured): RowText[] {
  const content = box.text?.trimEnd();
  const bounds = measured.boundsOf(box.id);
  if (!content || bounds === undefined || bounds.height < 1 || bounds.width < 1) {
    return [];
  }
  // Pane labels use these single-cell marks. For arbitrary text, leave its
  // entire allocation clear instead of treating a string's length as its width.
  const cells = /^[ -~▾▴›·←→─…]*$/.test(content) ? content.length : bounds.width;
  const x = Math.floor(bounds.x) + (content.length - content.trimStart().length);
  return [
    {
      key: box.key ?? box.id,
      x,
      y: Math.floor(bounds.y),
      end: Math.ceil(bounds.x + Math.min(bounds.width, cells)),
    },
  ];
}

const AREA_DIVIDERS: Readonly<Partial<Record<string, readonly string[]>>> = {
  "1": ["box:inspection:sidekick:divider", "box:content:sidekick:divider"],
  "2": ["box:document-row:rule", "box:round-activity:rule", "box:round-bar:divider"],
  "3": ["box:history:rule"],
  "4": ["box:sidebar:header:open"],
  "5": ["box:document:rule", "box:round-editor:rule", "box:transcript:header:open"],
  "6": ["box:inspection:tabs:open"],
};

function areaPosition(
  digit: string,
  measured: ReplMeasured,
  narrow: boolean,
  rows: readonly RowText[],
): readonly [number, number] | undefined {
  const narrowTab =
    digit === "4"
      ? "sessions:heading"
      : digit === "5"
        ? "entries:heading"
        : digit === "6"
          ? "surface:sidekick"
          : undefined;
  const position = (keys: readonly string[]) =>
    keys.map((key) => measured.boundsOf(key)).find((bounds) => bounds !== undefined);
  const divider = position(AREA_DIVIDERS[digit] ?? []);
  if (narrowTab !== undefined && narrow) {
    const tab = rows.find((row) => row.key === narrowTab);
    return tab && [tab.x, tab.y + 1];
  }
  if (divider !== undefined) {
    return [divider.x, divider.y];
  }
  if (digit === "1" && narrow) {
    const tab = rows.find((row) => row.key === "surface:sidekick");
    return tab && [tab.x + BADGE_WIDTH, tab.y + 1];
  }
  if (digit === "1") {
    const controls = position(["box:tray:controls"]);
    return controls && [controls.x, controls.y - 1];
  }
  if (digit === "4") {
    // The folded column's one button carries whichever tab it reopens.
    const tab =
      rows.find((row) => row.key === "conversation:tab:sessions") ??
      rows.find((row) => row.key === "conversation:tab:transcript");
    return tab && [tab.x, tab.y + 1];
  }
  if (digit === "2") {
    // In a running narrow Round the status touches the actions. Use the empty
    // cells between its controls so the shortcut leaves the status readable.
    if (narrow) {
      const running = position(["box:round-activity"]);
      const gap = position(["box:round-bar:space"]);
      if (running !== undefined && gap !== undefined && gap.width >= BADGE_WIDTH) {
        return [gap.x, gap.y];
      }
    }
    const actions = position(["box:round-editor:actions", "box:round-bar"]);
    const opener = rows.find((row) => row.key === "draft:new");
    return actions ? [actions.x, actions.y - 1] : opener && [opener.x, opener.y - 1];
  }
  if (digit === "5" || digit === "6") {
    const heading = rows.find((row) =>
      digit === "5"
        ? row.key === "work:crumbs" || row.key === "draft:heading"
        : row.key === "tab:sidekick",
    );
    return heading && [heading.x, heading.y + 1];
  }
  return undefined;
}

/** The area numbers cover dividers and leave the mounted controls alone. */
export function focusHintOps(
  root: ReplBox,
  measured: ReplMeasured,
  size: ReplTerminalSize,
  offered: readonly (readonly [digit: string, hint: ReplFocusHint])[],
): Op[] {
  const rows = flatten(root).flatMap((box) => rowText(box, measured));
  const narrow = rows.some((row) => row.key === "surface:sidekick");
  const ops: Op[] = [];
  for (const [digit] of offered) {
    const at = areaPosition(digit, measured, narrow, rows);
    if (at === undefined || at[0] + BADGE_WIDTH > size.columns || at[1] >= size.rows) {
      continue;
    }
    ops.push(
      open(`focus-hint:${digit}`, {
        layout: { width: fixed(BADGE_WIDTH), height: fixed(1) },
        floating: floating(Math.floor(at[0]), Math.floor(at[1])),
      }),
      badge(digit),
      close(),
    );
  }
  const legend = "1–6 move focus · Esc closes";
  const legendX = size.columns - legend.length - 1;
  if (!narrow && !rows.some((row) => row.y === 0 && row.end > legendX)) {
    ops.push(
      open("focus-hint:legend", {
        layout: { width: fixed(legend.length), height: fixed(1) },
        floating: floating(legendX, 0),
      }),
      text(legend, { color: PANEL_INK }),
      close(),
    );
  }
  return ops;
}

export const FOLLOW_RUNNING_COMPONENT = "Follow running component";

export function followTooltipOps(button: ReplBounds): Op[] {
  const label = FOLLOW_RUNNING_COMPONENT;
  return [
    open("work:follow-tooltip", {
      layout: { width: fixed(label.length), height: fixed(1) },
      floating: floating(
        Math.max(0, Math.floor(button.x + button.width) - label.length),
        Math.ceil(button.y + button.height),
      ),
    }),
    text(label, { color: PANEL_INK, bg: PANEL_COLOUR }),
    close(),
  ];
}
