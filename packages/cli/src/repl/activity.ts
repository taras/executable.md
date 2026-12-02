import type { TabBody } from "./tabs.ts";

export const ACTIVITY_TAB = "@activity";

export interface ReplActivity {
  readonly labels: readonly string[];
  readonly started: number;
}

function seconds(activity: ReplActivity, at: number): number {
  return Math.max(0, Math.floor(at - activity.started));
}

export function activityBody(activity: ReplActivity | undefined, at: number): TabBody {
  return {
    id: ACTIVITY_TAB,
    revision: 0,
    parts:
      activity === undefined
        ? []
        : [
            {
              key: "path",
              kind: "row",
              runs: [
                {
                  text: `${activity.labels.join(" › ")} · ${seconds(activity, at)}s`,
                  token: "metadata",
                },
              ],
            },
          ],
  };
}

export function nextActivitySecond(activity: ReplActivity, at: number): number {
  return activity.started + seconds(activity, at) + 1;
}
