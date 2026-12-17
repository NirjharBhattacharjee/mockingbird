import type { Grid } from "../inspect/probe.ts";

/**
 * A long clip cut into pieces for the segment cache (#567). The cache keeps
 * runs of whole clips, so a text changed over a minute-long clip encoded the
 * whole minute again: in pieces, only the ones under it are. A clip is cut
 * only where that renders as it would whole: played at its own speed, its
 * framing still, no transition or J/L cut, and only effects that look the
 * same on any stretch of it.
 */

/** How long a piece runs, in seconds of the source. */
export const PIECE_SECONDS = 10;

/** Effects that do the same to every frame, so a clip in pieces looks as it does whole. */
const STEADY = new Set(["grade", "color", "lut", "vignette", "sharpen", "blur", "crop", "gain"]);

type Cuttable = {
  from: number;
  to: number;
  speed?: number;
  moves?: unknown[];
  transition?: unknown;
  sound?: unknown;
  effects?: { name: string; mask?: unknown }[];
  /** Its frames: what it keeps of the frames ffmpeg gives it. */
  frames?: number;
  /** One of the pieces of a clip, each a segment of its own. */
  piece?: boolean;
  /** Seconds past `to` the last piece reads its picture for, its sound still ending at `to`. */
  spare?: number;
};

const steady = (c: Cuttable) =>
  (c.speed ?? 1) === 1 &&
  !c.moves?.length &&
  !c.transition &&
  !c.sound &&
  (c.effects ?? []).every((e) => STEADY.has(e.name) && !e.mask);

/** Up to a whole number, with a hair's leeway for a value that's whole but for rounding. */
const up = (x: number) => Math.ceil(x - 1e-6);

/**
 * `clips` with each steady one cut on its source's own grid of `every`
 * seconds, so trimming a clip's ends keeps the pieces between them. No
 * piece is shorter than half of `every`. One too short to cut keeps the
 * `frames` its pieces would have: a phone's first frame a tick late
 * otherwise lets the whole keep one that starts at `to` (#622).
 *
 * The pieces have the frames the whole clip has, no more and no fewer, or
 * the picture drifts from the sound by a frame at each cut. ffmpeg keeps a
 * clip's frames from the first at or after `from`, for `to - from` counted
 * from that frame. So each cut is half way between two frames, where it
 * can't land on the wrong side of one; and each piece keeps the `frames` it
 * has in the whole. The whole runs on past `to` when its first frame comes
 * after `from`, so the last piece reads a `spare` frame past `to` where it
 * would come up one short, and a trim doesn't decide whether a clip is cut
 * (#622). Only for a source whose frames are on a grid (`gridOf`) at
 * the output rate `fps`: at any other rate a piece's frames are chosen from
 * its own start, and they'd differ from the whole's.
 */
export function inPieces<C extends Cuttable>(
  clips: C[],
  fps: number,
  gridOf: (c: C) => Grid | undefined,
  every = PIECE_SECONDS,
): C[] {
  return clips.flatMap((c) => {
    const grid = gridOf(c);
    // probe rounds fps to 3 places: 29.97 for 30000/1001.
    if (!steady(c) || !grid || Math.abs(grid.rate - fps) > 5e-4) return [c];
    const frame = (t: number) => (t - grid.start) * grid.rate;
    const first = up(frame(c.from));
    const end = first + up((c.to - c.from) * grid.rate);
    const out: C[] = [];
    let from = c.from;
    let start = first;
    for (let k = Math.floor(c.from / every) + 1; k * every <= c.to - every / 2; k++) {
      // The frame that starts the next piece, and half a frame before it.
      const next = Math.round(frame(k * every));
      const at = grid.start + (next - 0.5) / grid.rate;
      if (at - from < every / 2) continue;
      out.push({ ...c, from, to: at, frames: next - start, piece: true });
      [from, start] = [at, next];
    }
    if (!out.length) return [{ ...c, frames: end - first }];
    // Read on to half a frame before the whole's last, past `to`, if it ends after it.
    const short = up((c.to - from) * grid.rate) < end - start;
    const spare = grid.start + (end - 0.5) / grid.rate - c.to;
    out.push({ ...c, from, to: c.to, frames: end - start, piece: true, ...(short && { spare }) });
    return out;
  });
}
