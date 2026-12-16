/**
 * Synthetic scenes with known defects, ported from color-grade-ai's
 * `eval_scenes.py` (MIT): a pristine frame (a neutral wall at the target
 * median, a grey step wedge, five skin tones, four saturated props), the
 * same frame with a defect applied, and the frame as a log camera would
 * record it. Auto-balance's tests and `bun run bench:colour` (#578) score
 * how much of each defect a grade removes.
 */
import { gradePixel } from "../src/bake.ts";
import { type BalanceResult, balance } from "../src/balance.ts";
import { deltaE2000, displayToLab } from "../src/colour.ts";
import { GRADE_DEFAULTS, type GradeInput, type Samples } from "../src/index.ts";
import { DECODE } from "../src/inputs.ts";
import { random } from "../src/stats.ts";

export const W = 240;
export const H = 180;

type V3 = [number, number, number];

export const SKIN_TONES: V3[] = [
  [0.86, 0.68, 0.58],
  [0.72, 0.53, 0.43],
  [0.55, 0.38, 0.29],
  [0.36, 0.24, 0.18],
  [0.22, 0.15, 0.12],
];
const PROPS: V3[] = [
  [0.72, 0.16, 0.18], // red fabric
  [0.18, 0.42, 0.68], // denim
  [0.24, 0.52, 0.26], // foliage
  [0.78, 0.62, 0.18], // brass
];
const NEUTRALS = [0.02, 0.14, 0.28, 0.42, 0.58, 0.72, 0.86, 0.96];

const clamp = (v: number) => Math.min(1, Math.max(0, v));

/** A correctly graded frame, 0-1 display RGB, as a `Samples`. */
export function pristine(seed = 0): Samples {
  const r = random(seed + 1);
  // Box-Muller: a normal draw from two uniform ones.
  const noise = (sd: number) =>
    sd * Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  const rgb = new Float32Array(W * H * 3);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const v = 0.4 + (0.1 * x) / (W - 1);
      for (let k = 0; k < 3; k++) rgb[(y * W + x) * 3 + k] = v + noise(0.004);
    }
  const patch = (y0: number, x0: number, h: number, w: number, c: V3) => {
    for (let y = y0; y < y0 + h; y++)
      for (let x = x0; x < x0 + w; x++)
        for (let k = 0; k < 3; k++) rgb[(y * W + x) * 3 + k] = (c[k] as number) + noise(0.006);
  };
  NEUTRALS.forEach((v, i) => {
    patch(6, 4 + i * 29, 32, 26, [v, v, v]);
  });
  SKIN_TONES.forEach((c, i) => {
    patch(56, 8 + i * 46, 54, 40, c);
  });
  PROPS.forEach((c, i) => {
    patch(124, 12 + i * 56, 42, 48, c);
  });
  return { rgb: rgb.map(clamp), width: W, height: H, shots: [0] };
}

export type Defect = {
  /** Each channel times this: a colour cast. */
  gains?: V3;
  /** v^gamma: over 1 darkens. */
  gamma?: number;
  /** Raises the floor: milky blacks. */
  lift?: number;
  /** The top end times this. */
  highlight?: number;
  /** Distance from Rec.709 luma times this. */
  saturation?: number;
  /** The skin patches alone times this: flushed or sunburnt skin. */
  skin?: V3;
};

/** Whether pixel `i` is in one of the skin patches. */
const inSkin = (i: number) => {
  const [x, y] = [i % W, Math.floor(i / W)];
  return y >= 56 && y < 110 && x >= 8 && (x - 8) % 46 < 40 && x < 8 + 5 * 46;
};

/** `s` with `d` applied, in eval_scenes.py's order. */
export function degrade(s: Samples, d: Defect): Samples {
  const rgb = new Float32Array(s.rgb.length);
  for (let i = 0; i < rgb.length; i += 3) {
    const skin = d.skin && inSkin(i / 3) ? d.skin : [1, 1, 1];
    let c = [0, 1, 2].map(
      (k) => (s.rgb[i + k] as number) * (d.gains?.[k] ?? 1) * (skin[k] as number),
    ) as V3;
    if (d.saturation !== undefined) {
      const y = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
      c = c.map((v) => y + (v - y) * (d.saturation as number)) as V3;
    }
    if (d.gamma !== undefined) c = c.map((v) => Math.max(0, v) ** (d.gamma as number)) as V3;
    if (d.lift) c = c.map((v) => (d.lift as number) + v * (1 - (d.lift as number))) as V3;
    if (d.highlight !== undefined) c = c.map((v) => v * (d.highlight as number)) as V3;
    rgb.set(c.map(clamp), i);
  }
  return { ...s, rgb };
}

/** color-grade-ai's eleven defects, and flushed skin, by name. */
export const CASES: Record<string, Defect> = {
  warm_tungsten: { gains: [1.22, 1, 0.78] },
  cool_daylight: { gains: [0.8, 1, 1.2] },
  green_led: { gains: [0.93, 1.12, 0.94] },
  magenta_stage: { gains: [1.14, 0.88, 1.1] },
  underexposed: { gamma: 1.55 },
  overexposed: { gamma: 0.62, highlight: 1.08 },
  milky_blacks: { lift: 0.16 },
  warm_and_dark: { gains: [1.18, 1, 0.82], gamma: 1.4 },
  cool_and_milky: { gains: [0.86, 1, 1.14], lift: 0.12 },
  washed_out: { saturation: 0.32 },
  oversaturated: { saturation: 1.95 },
  flushed_skin: { skin: [1.04, 0.86, 0.9] },
};

/**
 * The value lut3d would see from a camera recording display colour `v` in
 * `input`'s log: `v`^2.4 as scene light, then `DECODE`'s inverse by bisection.
 */
export function encodeLog(input: Exclude<GradeInput, "rec709">, v: number): number {
  const light = clamp(v) ** 2.4;
  let [lo, hi] = [0, 1];
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (DECODE[input](mid) < light) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** `s` as `input`'s log would record it: the curve only, not the gamut. */
export function asLog(s: Samples, input: Exclude<GradeInput, "rec709">, stops = 0): Samples {
  const k = 2 ** (stops / 2.4);
  return { ...s, rgb: s.rgb.map((v) => encodeLog(input, v * k)) };
}

/** How auto-balance did on one scene: the error before and after, and the mean ΔE2000 to the clean scene. */
export type SceneScore = {
  name: string;
  result: BalanceResult;
  /** The share of the error removed, `(before − after) / before`. */
  removed: number;
  de00Before: number;
  de00After: number;
};

/** Mean ΔE2000 between two frames, pixel by pixel. */
function meanDe(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < a.length; i += 3) {
    const at = (v: ArrayLike<number>) => [v[i], v[i + 1], v[i + 2]] as V3;
    sum += deltaE2000(displayToLab(at(a)), displayToLab(at(b)));
  }
  return sum / (a.length / 3);
}

/**
 * Each of `CASES` balanced with no reference and scored: what `bun run
 * bench:colour` prints and `balance.test.ts` puts a floor on.
 */
export function scoreScenes(): SceneScore[] {
  const clean = pristine();
  return Object.entries(CASES).map(([name, defect]) => {
    const bad = degrade(clean, defect);
    const r = balance(bad);
    const g = { ...GRADE_DEFAULTS, ...r.settings };
    const fixed = new Float32Array(bad.rgb.length);
    for (let i = 0; i < fixed.length; i += 3)
      fixed.set(gradePixel([bad.rgb[i], bad.rgb[i + 1], bad.rgb[i + 2]] as V3, g), i);
    return {
      name,
      result: r,
      removed: (r.before.total - r.after.total) / r.before.total,
      de00Before: meanDe(bad.rgb, clean.rgb),
      de00After: meanDe(fixed, clean.rgb),
    };
  });
}
