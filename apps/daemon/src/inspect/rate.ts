/** The rates video is made at. */
const RATES = [24000 / 1001, 24, 25, 30000 / 1001, 30, 48, 50, 60000 / 1001, 60, 120, 240];

/** Frames closer than this, in seconds, came late and all at once: no camera runs at 500 a second here. */
const CLUMP = 0.002;

/** How many gaps in a row make a stretch that's moving. */
const RUN = 10;

/** The most frames missing in a row that still say how long one lasts. */
const MISSED = 4;

/**
 * The rate a picture runs at while it moves, from its frames' `times` in seconds, for one whose
 * frames aren't at one rate throughout (#899). A screen recorder writes a frame only when
 * something changes and a webcam drops some, so frames over length says 11 a second for a
 * recording that scrolls at 30. And the rate ffprobe says (`r_frame_rate`) is a guess, wrong for
 * many: 60 for a phone's 240, 8609/1316 for a screen recording in Matroska.
 *
 * The fastest stretch of RUN gaps says about how long a frame lasts: its third shortest, as some
 * of them can have a frame missing. Then every gap that's a few whole frames long, or 2 ms (a
 * coarse clock) and 15% (wobble) off that, is measured over the frames it stands for, so frames
 * a little either side of their places average out. The rate is the one of RATES within 1%, if
 * there is one. A picture that has most of its frames missing at 120 a second is given 60, which
 * screens and players show. Undefined with too few frames to say.
 */
export function runningAt(times: number[]): number | undefined {
  const seen: number[] = [];
  for (const t of times.toSorted((a, b) => a - b)) {
    if (!seen.length || t - (seen.at(-1) as number) >= CLUMP) seen.push(t);
  }
  const gaps = seen.slice(1).map((t, i) => t - (seen[i] as number));
  let fastest = Number.POSITIVE_INFINITY;
  let gap = 0;
  for (let i = RUN; i < seen.length; i++) {
    const lasts = (seen[i] as number) - (seen[i - RUN] as number);
    if (lasts >= fastest) continue;
    fastest = lasts;
    gap = gaps.slice(i - RUN, i).sort((a, b) => a - b)[2] as number;
  }
  if (!gap) return;
  // Again from what that gives: one gap is only near a frame's length.
  for (let again = 0; again < 3; again++) {
    let [length, count] = [0, 0];
    for (const g of gaps) {
      const n = Math.round(g / gap);
      if (n < 1 || n > MISSED + 1 || Math.abs(g - n * gap) > 0.002 + 0.15 * gap) continue;
      length += g;
      count += n;
    }
    if (count) gap = length / count;
  }
  const near = RATES.reduce((a, b) => (Math.abs(b * gap - 1) < Math.abs(a * gap - 1) ? b : a));
  const rate = Math.abs(near * gap - 1) < 0.01 ? near : 1 / gap;
  const average = gaps.length / ((seen.at(-1) as number) - (seen[0] as number));
  return average > 60 ? rate : rate / Math.ceil(rate / 60 - 1e-3);
}
