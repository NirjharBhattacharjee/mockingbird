/**
 * Solving for settings in a closed loop, as the reference match does
 * (docs/COLOUR_MATCH.md §1), ported from color-grade-ai's `solve_grade.py`
 * (MIT). Each stage works its settings out from a picture as read, then
 * tries them through `gradePixel` itself.
 */
import { gradePixel } from "./bake.ts";
import type { BalanceRead } from "./balance-read.ts";
import { hueDelta } from "./colour.ts";
import type { Grade, Samples } from "./index.ts";
import type { V3 } from "./inputs.ts";

/** Most pixels the loop grades per try. */
const MOST = 16384;
const SCALES = Array.from({ length: 15 }, (_, i) => (i + 1) / 10);

const round = (v: number, digits: number) => Number(v.toFixed(digits));

/** A stage: from the picture as it is now (`R`, as read) and the settings so far, the settings at strength `s`, or nothing to do. */
export type Fit<R = BalanceRead> = (
  r: R,
  now: Partial<Grade>,
) => ((s: number) => Partial<Grade>) | undefined;

/** A hue curve's bump 30° either side of `hue` (degrees), peaking at `y` (0.5 is none), as curve text. */
function bump(hue: number, y: number): string {
  const points: [number, number][] = [
    [(hue + 330) % 360, 0.5],
    [hue, Math.min(1, Math.max(0, y))],
    [(hue + 30) % 360, 0.5],
  ];
  points.sort((a, b) => a[0] - b[0]);
  return points.map(([h, v]) => `${round(h / 360, 4)}/${round(v, 4)}`).join(" ");
}

/** A hue curve bump 30° either side of skin's `hue` that turns it to `target`, when it's more than 3° off. */
export function skinBump(hue: number, target: number): ((s: number) => Partial<Grade>) | undefined {
  const d = hueDelta(target, hue);
  if (Math.abs(d) <= 3) return;
  return (s) => ({ hueHue: bump(hue, 0.5 - (d * s) / 120) });
}

/** At most `most` of `s`'s pixels, spread evenly. */
export function some(s: Samples, most = MOST): Float64Array {
  const total = Math.floor(s.rgb.length / 3);
  const n = Math.min(total, most);
  const out = new Float64Array(n * 3);
  for (let k = 0; k < n; k++) {
    const i = Math.floor(((k + 0.5) * total) / n) * 3;
    out.set([s.rgb[i] as number, s.rgb[i + 1] as number, s.rgb[i + 2] as number], k * 3);
  }
  return out;
}

/** `px` (display RGB, three numbers a pixel) through `g`. */
export function gradeAll(px: ArrayLike<number>, g: Grade): Float64Array {
  // A copy: `gradePixel` reads a grade object once and keeps what it built.
  const now = { ...g };
  const out = new Float64Array(px.length);
  for (let i = 0; i < px.length; i += 3)
    out.set(gradePixel([px[i], px[i + 1], px[i + 2]] as V3, now), i);
  return out;
}

/**
 * The closed loop: each stage in turn fits its settings to the picture the
 * ones before left, tries them at 0.1 to 1.5 times that through `graded`,
 * and keeps the strength that lowers `error` most, or none; `ok` can refuse
 * a candidate (the match refuses one that bands). The greedy search can drop
 * a step that would have helped a later one, so the chain at face value
 * (every stage at 1) is tried too, and whichever measures lower wins.
 */
export function fitStages<R>(
  graded: (g: Partial<Grade>) => Float64Array,
  stages: Fit<R>[],
  read: (rgb: Float64Array) => R,
  error: (r: R) => number,
  ok: (g: Partial<Grade>) => boolean = () => true,
  start: Partial<Grade> = {},
): Partial<Grade> {
  const errorOf = (b: Partial<Grade>) => error(read(graded(b)));
  const chain = (search: boolean): Partial<Grade> => {
    let now: Partial<Grade> = { ...start };
    let best = errorOf(now);
    for (const fit of stages) {
      const at = fit(read(graded(now)), now);
      if (!at) continue;
      if (!search) {
        if (ok({ ...now, ...at(1) })) now = { ...now, ...at(1) };
        continue;
      }
      for (const k of SCALES) {
        const tryIt = { ...now, ...at(k) };
        const e = errorOf(tryIt);
        if (e < best - 1e-6 && ok(tryIt)) [best, now] = [e, tryIt];
      }
    }
    return now;
  };
  const [searched, plain] = [chain(true), chain(false)];
  return errorOf(plain) < errorOf(searched) - 1e-9 ? plain : searched;
}
