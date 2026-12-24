/**
 * How long something has taken, as the REPL writes it.
 *
 * Two units at most, so a time stays short however long it is. A time that is
 * still running keeps both of its units at a fixed width, so the text beside it
 * does not jump. A finished time never changes, so it drops a second unit that
 * is zero.
 */

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function elapsedTime(seconds: number, state: "running" | "finished"): string {
  if (state === "finished" && seconds < 1) {
    return "<1s";
  }
  const whole = Math.max(0, Math.floor(seconds));
  if (whole < MINUTE) {
    return `${whole}s`;
  }
  const [unit, name, part, partName] =
    whole < HOUR
      ? [MINUTE, "m", 1, "s"]
      : whole < DAY
        ? [HOUR, "h", MINUTE, "m"]
        : [DAY, "d", HOUR, "h"];
  const first = `${Math.floor(whole / unit)}${name}`;
  const second = Math.floor((whole % unit) / part);
  return state === "finished" && second === 0
    ? first
    : `${first} ${String(second).padStart(2, "0")}${partName}`;
}
