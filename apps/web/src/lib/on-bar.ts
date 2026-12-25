import type { Bar } from "@mockingbird/wire";

/**
 * Where to send the player for `time` on `bar`: inside the frames the render shows it for (#1145).
 * A cut is on a whole frame, so at the bar's own start or end the picture can be its neighbour's.
 */
export const onBar = (bar: Pick<Bar, "seen"> | undefined, time: number) =>
  bar?.seen ? Math.min(Math.max(time, bar.seen[0]), bar.seen[1]) : time;
