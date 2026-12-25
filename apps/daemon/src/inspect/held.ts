import { type Grid, heldFrom, ON_TIME, onRate, type probe } from "./probe.ts";

/**
 * The first frame of `c`'s picture on its source's grid, from 0: the one nearest its start, as a
 * copied clip has it (#1152). A cut on a frame is a time in milliseconds in a project, 1.667 for
 * frame 50 at 30 a second, and the first one from there on was frame 51.
 */
export const firstOf = ({ rate, start }: Grid, c: { from: number }) =>
  Math.max(0, Math.round((c.from - start) * rate + 1e-6));

/**
 * Which of `times`, frames evenly spaced at `rate` ("30000/1001"), is nearest `t`, the later of two
 * as near, as `firstOf` has it. Each is taken at its place: a Matroska file's are rounded to the
 * millisecond, and half way between two frames that picked the wrong one.
 */
export function nearestOf(times: number[], t: number, rate = ""): number {
  const [n = 0, d = 0] = rate.split("/").map(Number);
  const far = (x: number) => {
    const on = (Math.round((x * n) / d) * d) / n;
    return Math.abs((Math.abs(on - x) < 1e-3 ? on : x) - t);
  };
  return times.toSorted((a, b) => a - b).reduce((a, b) => (far(b) <= far(a) + 1e-6 ? b : a));
}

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
 * screen there off a grid, the picture's first if it starts later (#879), or its last from then on:
 * the sound can run on past it (#948), and in a slow video it's shown for seconds (#1229).
 */
export async function heldAt(
  path: string,
  t: number,
  { grid, zero, seconds, pictureEnd }: Awaited<ReturnType<typeof probe>>,
): Promise<number | undefined> {
  if (!grid) return heldFrom(path, t, zero);
  const frame = 1 / grid.rate;
  if (t < pictureEnd - 2 * frame) return firstAfter(grid, t);
  const last = await heldFrom(path, seconds, zero);
  // In the first half of the last frame, that's the nearest one still (#1152).
  const past = last !== undefined && firstOf(grid, { from: t }) > firstOf(grid, { from: last });
  return past ? last : firstAfter(grid, t);
}

/** A rate as ffprobe says it, "30000/1001": 0 when it can't tell. */
export function rateOf(said?: string): number {
  const [n = 0, d = 0] = (said ?? "").split("/").map(Number);
  return n && d ? n / d : 0;
}

/**
 * Whether the frames up to `t`, and the one after it, are on the places of the rate the file says,
 * with none missing: then render opens a clip at the frame nearest its start, and a still does
 * too (#1152). Anywhere else, a gap in a screen recording above all, it's the frame on screen then
 * (#1169). With none after it in `times`, that's the last frame there is, or a long gap.
 */
export function steady(
  times: number[],
  t: number,
  picture?: { r_frame_rate?: string; avg_frame_rate?: string },
): boolean {
  const [said, mean] = [rateOf(picture?.r_frame_rate), rateOf(picture?.avg_frame_rate)];
  const before = times.filter((x) => x <= t + ON_TIME);
  const next = Math.min(...times.filter((x) => x > t + ON_TIME));
  return (
    said > 0 &&
    Math.abs(mean / said - 1) < 0.01 &&
    before.length > 0 &&
    // From partway in, the first one's time is rounded to a millisecond too.
    onRate([...before, next], said, 1.1e-3)
  );
}
