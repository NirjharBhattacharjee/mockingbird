/** When a clip starts to show: at the frame the render puts its cut on (#1145), or its own start when that isn't known. */
export const shownFrom = (c: { start: number; shownFrom?: number }) => c.shownFrom ?? c.start;

/**
 * The clip playing at `time`: the last that shows by then, else the first. So a clip
 * with a transition wins over the one it overlaps, and the video's end stays on the last.
 * The 0.0001 covers a player that reads a cut back a microsecond early (#860); 0.001 would
 * reach the next clip from the moment the live view holds 0.001 inside one.
 */
export const clipAt = <C extends { start: number; shownFrom?: number }>(
  clips: readonly C[],
  time: number,
) => clips.findLast((c) => shownFrom(c) <= time + 0.0001) ?? clips[0];
