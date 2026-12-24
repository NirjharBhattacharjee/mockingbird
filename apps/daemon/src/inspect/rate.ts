/** The rates video is made at, a webcam's in low light among them. */
const RATES = [
  ...[5, 10, 12, 12.5, 15, 20, 24000 / 1001, 24, 25, 30000 / 1001, 30],
  ...[48, 50, 60000 / 1001, 60, 120, 240],
];

/** Frames closer than this, in seconds, came late and all at once: no camera runs at 500 a second here. */
const CLUMP = 0.002;

/** How many gaps in a row make a stretch that's moving. */
const RUN = 10;

/** The most frames missing in a row that still say how long one lasts. */
const MISSED = 4;

const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
const middle = (list: number[]) =>
  list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)] as number;

/** The rate of RATES a frame of `gap` seconds is within 1% of, if there is one. */
const usual = (gap: number) => {
  const off = (rate: number) => Math.abs(rate * gap - 1);
  const near = RATES.reduce((a, b) => (off(b) < off(a) ? b : a));
  return off(near) < 0.01 ? near : undefined;
};

/**
 * The rate a picture runs at while it moves, from its frames' `times` in seconds, for one whose
 * frames aren't at one rate throughout (#899). A screen recorder writes a frame only when
 * something changes and a webcam drops some, so frames over length says 11 a second for a
 * recording that scrolls at 30. And the rate ffprobe says (`r_frame_rate`) is a guess, wrong for
 * many: 60 for a phone's 240, 8609/1316 for a screen recording in Matroska.
 *
 * `steady` answers for one that keeps going, `moving` for one that stops or drops frames.
 * Frames over length is the last word. The rate is the one of RATES within 1%, if there is
 * one. A picture that has most of its frames missing at 120 a second is given 60, which
 * screens and players show. Undefined with too few frames to say.
 */
export function runningAt(times: number[]): number | undefined {
  const seen: number[] = [];
  for (const t of times.toSorted((a, b) => a - b)) {
    if (!seen.length || t - (seen.at(-1) as number) >= CLUMP) seen.push(t);
  }
  if (seen.length <= RUN) return;
  const gaps = seen.slice(1).map((t, i) => t - (seen[i] as number));
  const all = mean(gaps);
  const gap = steady(gaps) ?? moving(gaps) ?? all;
  const rate = usual(gap) ?? 1 / gap;
  if (all < 1 / 60 || rate <= 60) return rate;
  // Short of 100, it's a shaky 60: its fastest frames read fast.
  return rate < 100 ? 60 : rate / Math.ceil(rate / 60 - 1e-3);
}

/**
 * How long a frame lasts when most of `gaps` are within 40% of the middle one and still differ
 * from each to the next: a camera's, its frames off their places. Its fastest second isn't its
 * rate, since what's early in one gap is late in the next. So each frame is put on the nearest
 * place after the ones before it, and it's the length of the recording over its places, which is
 * frames over length when none is missing. A stall is left out. Undefined where gaps are alike
 * from one to the next, as a screen recording's are, or a phone's 30 that turns 24 in the dark.
 */
function steady(gaps: number[]): number | undefined {
  const mid = middle(gaps);
  const alike = gaps.filter((g) => Math.abs(g - mid) <= 0.4 * mid);
  const wobble = middle(gaps.slice(1).map((g, i) => Math.abs(g - (gaps[i] as number))));
  if (alike.length < 0.6 * gaps.length || wobble <= CLUMP) return;
  // With none missing it's exact: 40% early and then 40% late is less than two frames.
  if (gaps.every((g) => g < 1.8 * mid)) return mean(gaps);
  let gap = mean(alike);
  for (let again = 0; again < 3; again++) {
    let [length, places] = [0, 0];
    // How far the last frame was after its place, and how many frames that's been followed over.
    let [late, followed] = [0, 1];
    for (const g of gaps) {
      const n = Math.max(0, Math.round((late + g) / gap));
      if (n > MISSED + 1) {
        [late, followed] = [0, 1];
        continue;
      }
      length += g;
      places += n;
      // The places follow the frames slowly: `gap` isn't quite right yet, and a clock drifts.
      late = (late + g - n * gap) * (1 - Math.max(0.2, 1 / ++followed));
    }
    gap = length / places;
  }
  return gap;
}

/**
 * How long a frame lasts in the fastest stretch of RUN of `gaps` that the others bear out. The
 * third shortest of a stretch says about how long, as some can have a frame missing. Then every
 * gap that's a few whole frames long, or 2 ms (a coarse clock) and 15% (wobble) off that, is
 * measured over the frames it stands for. A second or so of them have to agree, and be most of
 * the gaps that short: a dozen frames that came in a burst aren't its rate.
 */
function moving(gaps: number[]): number | undefined {
  const runs: { lasts: number; gap: number }[] = [];
  for (let i = RUN; i <= gaps.length; i++) {
    const run = gaps.slice(i - RUN, i);
    runs.push({ lasts: mean(run), gap: run.sort((a, b) => a - b)[2] as number });
  }
  const tried: number[] = [];
  for (const run of runs.sort((a, b) => a.lasts - b.lasts)) {
    let { gap } = run;
    if (tried.some((t) => Math.abs(gap / t - 1) < 0.05)) continue;
    tried.push(gap);
    let agree = 0;
    // Again from what that gives: one gap is only near a frame's length.
    for (let again = 0; again < 3; again++) {
      let [length, count] = [0, 0];
      agree = 0;
      for (const g of gaps) {
        const n = Math.round(g / gap);
        if (n < 1 || n > MISSED + 1 || Math.abs(g - n * gap) > CLUMP + 0.15 * gap) continue;
        length += g;
        count += n;
        agree++;
      }
      if (count) gap = length / count;
    }
    const short = gaps.filter((g) => g < (MISSED + 1.5) * gap).length;
    if (agree >= Math.min(2 * RUN, gaps.length / 2) && agree > short / 2) return gap;
  }
}
