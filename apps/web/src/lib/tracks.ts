import type { Bar } from "@mockingbird/wire";

/** The most lanes sounds are spread over: with more at once, the rest share the last. */
const MOST = 3;

/**
 * Sounds as lanes with nothing over anything else, in as few as that takes, up to MOST. Each goes
 * in the first that's free when it starts, so one lane holds them all while none overlap.
 */
export function lanes(bars: Bar[]): Bar[][] {
  const out: Bar[][] = [[]];
  for (const bar of [...bars].sort((a, b) => a.start - b.start)) {
    // A thousandth over is only rounding.
    const free = out.find((l) => l.every((b) => b.start + b.length <= bar.start + 0.001));
    if (free) free.push(bar);
    else if (out.length < MOST) out.push([bar]);
    else out[MOST - 1]?.push(bar);
  }
  return out;
}

/**
 * The furthest a video of `length` seconds zooms in, times its whole length: 32, or as far as leaves
 * five seconds in view. In an hour's, 32 still shows two minutes, too much to see a cut on a word.
 */
export const mostZoom = (length: number) => Math.max(32, length / 5);
/** A zoom slider goes by powers up to `most`, so each step of it looks as big as the last: 0 is all of the video. */
export const zoomAt = (share: number, most: number) => most ** share;
export const shareOf = (zoom: number, most: number) => Math.log(zoom) / Math.log(most);
