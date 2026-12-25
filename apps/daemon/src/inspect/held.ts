import { type Grid, heldFrom, ON_TIME, type probe } from "./probe.ts";

/**
 * The first frame of `c`'s picture on its source's grid, from 0: the one nearest its start, as a
 * copied clip has it (#1152). A cut on a frame is a time in milliseconds in a project, 1.667 for
 * frame 50 at 30 a second, and the first one from there on was frame 51.
 */
export const firstOf = ({ rate, start }: Grid, c: { from: number }) =>
  Math.max(0, Math.round((c.from - start) * rate + 1e-6));

/** How long before a frame a file is opened for it, in seconds: a Matroska file's times are rounded to the millisecond. */
export const EARLY = 6e-4;

/**
 * When the first frame of a picture on `grid` shows in a clip from `t`, before
 * the picture starts: its own time, less the part of a frame every clip on a
 * grid is early by. Undefined if it starts less than a frame after `t`. The
 * clip holds that frame until then, or the picture would start early (#879).
 */
export function firstAfter({ rate, start }: Grid, t: number): number | undefined {
  const frames = Math.floor((start - t) * rate + 1e-6);
  return frames > 0 ? t + frames / rate : undefined;
}

/**
 * The frame a clip of `path` from `t` opens at when it isn't the first at or after `t`: the one on
 * screen there off a grid, the picture's first if it starts later (#879), or its last if the
 * sound runs on past it (#948).
 */
export async function heldAt(
  path: string,
  t: number,
  { grid, zero, seconds, pictureEnd }: Awaited<ReturnType<typeof probe>>,
): Promise<number | undefined> {
  if (!grid) return heldFrom(path, t, zero);
  const frame = 1 / grid.rate;
  if (pictureEnd > seconds - frame || t < pictureEnd - 2 * frame) return firstAfter(grid, t);
  const last = await heldFrom(path, seconds, zero);
  return last !== undefined && last < t - ON_TIME ? last : undefined;
}
