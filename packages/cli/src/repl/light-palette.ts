import type { BorderSide, Op } from "../../generated/tty/mod.js";
import { REPL_PALETTE, terminalColour } from "./presentation-style.ts";

const LIGHT_PALETTE = {
  source: 0x2a343b,
  output: 0x1b2329,
  heading: 0x12181c,
  muted: 0x4f5c65,
  feedbackReceipt: 0x515e67,
  label: 0x515e67,
  sourceHeading: 0x3d3580,
  delimiter: 0x1f6a7a,
  attribute: 0x43607a,
  quoted: 0x755000,
  brace: 0x5b45b0,
  reference: 0x5a4aa8,
  number: 0x934a0f,
  string: 0x1f6b3a,
  punctuation: 0x4f5c65,
  success: 0x1b6e3d,
  failure: 0xb3261e,
  restoreFailureSurface: 0xfbe9e7,
  restoreFailureEdge: 0xd9928b,
  waiting: 0x7f5000,
  focus: 0x006a85,
  focusHint: 0xffd35a,
  filledInk: 0x12181c,
  answerSurface: 0xf0b93a,
  formFieldSurface: 0xe8eef1,
  highlightSurface: 0xc3e2ec,
  selectionSurface: 0xc3e2ec,
  copyReceiptSurface: 0xd5ebf2,
  copyReceiptInk: 0x1b2329,
  historical: 0x755000,
  historySurface: 0xf3f6f8,
  draftSurface: 0xfbfcfd,
  fieldSurface: 0xfbfcfd,
  applicationSurface: 0xfbfcfd,
  drawerSurface: 0xf3f6f8,
  centreSurface: 0xfbfcfd,
  sideSurface: 0xf3f6f8,
  rightSurface: 0xf3f6f8,
  transcriptHeaderSurface: 0xe4ebef,
  inspectionHeaderSurface: 0xdde6eb,
  columnDivider: 0x8b9ba6,
  chromeEdge: 0xb9c5cd,
  lifecycleEnter: 0x1b6e3d,
  lifecycleActive: 0x006a85,
  lifecycleWaiting: 0x7f5000,
  lifecycleExit: 0xb3261e,
  lifecycleSettled: 0x1b6e3d,
  lifecycleFailed: 0xb3261e,
  railActive: 0x5fa9bd,
  railWaiting: 0xa86f00,
  railExit: 0xd08a84,
  railSettled: 0xa3bfae,
  railPending: 0xd8e0e5,
  historyRail: 0xd8e0e5,
  historyTitle: 0x515e67,
  historyEntryEarlier: 0x2a343b,
  historyTickEarlier: 0x1b2329,
  historyMinorEarlier: 0x006a85,
  historyEntryLater: 0x4f5c65,
  historyMinorLater: 0x4f5c65,
  historySelected: 0x755000,
  historyHeadLive: 0x006a85,
  historyHead: 0x4f5c65,
  chromeSurface: 0xe4ebef,
  transcriptPaneSurface: 0xfbfcfd,
  conversationSurface: 0xfbfcfd,
  paneHeaderSurface: 0xfbfcfd,
  composerSurface: 0xfbfcfd,
  buttonSurface: 0xdae3e8,
  buttonTitle: 0x12181c,
  inactiveAction: 0x87939b,
  stopTitle: 0xb3261e,
  loopCustomized: 0x6a4bb0,
  paneDivider: 0xb9c5cd,
  sideDivider: 0xd8e0e5,
  queued: 0x515e67,
  originPerson: 0x12181c,
  originSidekick: 0x00618f,
  originAgent: 0x934a0f,
  originAttachment: 0x6b3f92,
  originRepl: 0x1a6632,
  roundChipSurface: 0xfbfcfd,
  personChipSurface: 0xfbfcfd,
  personRule: 0xfbfcfd,
  ansiBlack: 0x1f272d,
  ansiRed: 0xb02a22,
  ansiGreen: 0x1c7040,
  ansiYellow: 0x7d5200,
  ansiBlue: 0x1f5fa8,
  ansiMagenta: 0x7a3f9a,
  ansiCyan: 0x0a6c7e,
  ansiWhite: 0x55626b,
  ansiBrightBlack: 0x5a6770,
  ansiBrightRed: 0xc0392f,
  ansiBrightGreen: 0x217a47,
  ansiBrightYellow: 0x8a5c00,
  ansiBrightBlue: 0x2a6cb8,
  ansiBrightMagenta: 0x8a4cab,
  ansiBrightCyan: 0x0f7688,
  ansiBrightWhite: 0x2e383f,
} satisfies Record<keyof typeof REPL_PALETTE, number>;

const colors: Readonly<Partial<Record<number, number>>> = Object.freeze(
  Object.fromEntries(
    Object.entries(REPL_PALETTE).flatMap(([key, original]) => {
      const light = Object.entries(LIGHT_PALETTE).find(([name]) => name === key);
      return light === undefined || key === "filledInk"
        ? []
        : [[terminalColour(original), terminalColour(light[1])]];
    }),
  ),
);

const focus = terminalColour(REPL_PALETTE.focus);
const filledInk = terminalColour(REPL_PALETTE.filledInk);
const caretInk = terminalColour(REPL_PALETTE.composerSurface);
const inactive = terminalColour(REPL_PALETTE.inactiveAction);

function color(value: number): number {
  return colors[value] ?? value;
}

function optional(value: number | undefined): number | undefined {
  return value === undefined ? undefined : color(value);
}

function side(value: BorderSide | undefined): BorderSide | undefined {
  if (typeof value !== "object") {
    return value;
  }
  return { ...value, color: optional(value.color), bg: optional(value.bg) };
}

export function lightFrame(ops: readonly Op[]): readonly Op[] {
  const backgrounds: (number | undefined)[] = [];
  return ops.map((op): Op => {
    switch (op.directive) {
      case 2: {
        backgrounds.push(op.bg ?? backgrounds.at(-1));
        const border = op.border;
        return {
          ...op,
          bg: optional(op.bg),
          ...(border && {
            border: {
              ...border,
              color: color(border.color),
              bg: optional(border.bg),
              left: side(border.left),
              right: side(border.right),
              top: side(border.top),
              bottom: side(border.bottom),
            },
          }),
        };
      }
      case 3: {
        const bg = op.bg ?? backgrounds.at(-1);
        const ink = op.color;
        return {
          ...op,
          color:
            bg === focus && (ink === filledInk || ink === caretInk)
              ? terminalColour(0xffffff)
              : ink === filledInk
                ? terminalColour(LIGHT_PALETTE.filledInk)
                : optional(ink),
          bg: ink === inactive && op.bg !== undefined ? terminalColour(0xeef2f4) : optional(op.bg),
        };
      }
      case 4:
        backgrounds.pop();
        return op;
      default:
        return op;
    }
  });
}
