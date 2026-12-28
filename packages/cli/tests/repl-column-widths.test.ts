import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import {
  conversationTabsPlacement,
  questionRoomBeside,
  routeDrawerRect,
  sidekickDrawerRect,
  workspaceConversationWidth,
  workspaceTranscriptWidth,
  workspaceWorkWidth,
} from "../src/repl/layout.ts";

const widths = (columns: number, folded: boolean) => {
  const size = { columns, rows: 50 };
  return [
    workspaceTranscriptWidth(size, folded),
    workspaceWorkWidth(size, folded),
    workspaceConversationWidth(size, folded),
  ];
};

describe("Column widths", () => {
  // oxlint-disable-next-line require-yield
  it("divides a frame of three columns between Sessions, the Round and Sidekick", function* () {
    for (const [columns, sessions, work, sidekick] of [
      [120, 24, 40, 56],
      [157, 35, 53, 69],
      [160, 36, 54, 70],
      [190, 39, 65, 86],
      [240, 46, 95, 99],
      [320, 48, 173, 99],
    ]) {
      expect(widths(columns, false)).toEqual([sessions, work, sidekick]);
    }
  });

  // oxlint-disable-next-line require-yield
  it("gives the folded column's cells to the other two", function* () {
    for (const [columns, work, sidekick] of [
      [120, 52, 68],
      [157, 68, 89],
      [160, 69, 91],
      [190, 91, 99],
      [240, 141, 99],
      [320, 221, 99],
    ]) {
      expect(widths(columns, true)).toEqual([0, work, sidekick]);
    }
  });

  // oxlint-disable-next-line require-yield
  it("widens no column by more than a frame grows, and leaves out none of its cells", function* () {
    for (const folded of [false, true]) {
      let before = widths(120, folded);
      for (let columns = 121; columns <= 400; columns += 1) {
        const now = widths(columns, folded);
        expect(now.reduce((sum, one) => (sum ?? 0) + (one ?? 0), 0)).toBe(columns);
        now.forEach((one, at) => {
          expect((one ?? 0) - (before[at] ?? 0)).toBeGreaterThanOrEqual(-1);
          expect((one ?? 0) - (before[at] ?? 0)).toBeLessThanOrEqual(1);
        });
        before = now;
      }
    }
  });

  // oxlint-disable-next-line require-yield
  it("has no column in a narrow frame, folded or not", function* () {
    for (const folded of [false, true]) {
      const size = { columns: 72, rows: 20 };
      expect(workspaceTranscriptWidth(size, folded)).toBe(undefined);
      expect(workspaceWorkWidth(size, folded)).toBe(undefined);
      expect(workspaceConversationWidth(size, folded)).toBe(undefined);
    }
  });

  // oxlint-disable-next-line require-yield
  it("places each drawer over the columns the frame draws", function* () {
    const size = { columns: 157, rows: 45 };
    expect(routeDrawerRect(size, undefined, true, true, false)).toMatchObject({ x: 0, width: 88 });
    expect(routeDrawerRect(size, undefined, true, true, true)).toMatchObject({ x: 0, width: 68 });
    expect(sidekickDrawerRect(size, true, false)).toMatchObject({ x: 88, width: 69 });
    expect(sidekickDrawerRect(size, true, true)).toMatchObject({ x: 68, width: 89 });
  });

  // oxlint-disable-next-line require-yield
  it("keeps both tab labels whole beside the fold button at every width", function* () {
    const tabs = " Sessions  Transcript ".length;
    expect(conversationTabsPlacement(24, tabs)).toEqual({ inset: 0, fold: 2, end: 0 });
    expect(conversationTabsPlacement(25, tabs)).toEqual({ inset: 0, fold: 3, end: 0 });
    expect(conversationTabsPlacement(27, tabs)).toEqual({ inset: 2, fold: 3, end: 0 });
    expect(conversationTabsPlacement(28, tabs)).toEqual({ inset: 2, fold: 3, end: 1 });
    expect(conversationTabsPlacement(48, tabs)).toEqual({ inset: 2, fold: 3, end: 1 });
  });
});

describe("A question beside its answers", () => {
  it("leaves the spacer its gap, so a question one cell too long goes above", function* () {
    // " Discard draft?" before " Cancel " and " Discard " fits a footer of 35, not 34.
    expect(questionRoomBeside(35, [8, 9])).toBe(" Discard draft?".length);
    expect(questionRoomBeside(34, [8, 9])).toBe(" Discard draft?".length - 1);
    // "× Changed on disk", one cell in, before Cancel, Reload and Overwrite fits 49, not 48.
    expect(questionRoomBeside(49, [8, 8, 11]) - 1).toBe("× Changed on disk".length);
    expect(questionRoomBeside(48, [8, 8, 11]) - 1).toBe("× Changed on disk".length - 1);
  });

  it("has no room at all where the answers fill the row", function* () {
    expect(questionRoomBeside(20, [8, 9])).toBe(0);
    expect(questionRoomBeside(18, [8, 9])).toBe(-2);
  });
});
