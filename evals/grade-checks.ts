/**
 * What makes a grade right, and what makes it good, as numbers read off the
 * picture before and after it. Two scores, never added up: a grade can be
 * correct and dull, or striking and wrong.
 *
 * Every bar was set by measuring finished films (docs/COLOUR_FILM.md) and is
 * checked both ways by `bun run bench:grade`: the colourist's own grades
 * must pass, and a set of bad ones, a look laid on with no correction above
 * all, must fail.
 */
import {
  deltaE2000,
  displayToLab,
  displayToOklab,
  isSkinRgb,
  luma,
  toLch,
} from "../packages/grade/src/colour.ts";
import type { V3 } from "../packages/grade/src/inputs.ts";
import { quantiles } from "../packages/grade/src/stats.ts";

export type Check = {
  name: string;
  about: "correct" | "good";
  /** Undefined when the picture can't show it, such as skin with nobody in it. */
  ok?: boolean;
  measured: string;
};

const mean = (a: ArrayLike<number>) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] as number;
  return a.length ? s / a.length : Number.NaN;
};
/** The fewest pixels a face is judged on. */
const FACE_PIXELS = 40;
const f = (v: number, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : "none");

/**
 * A picture as the checks read it, `px` display RGB pixels. `from`, the
 * picture before the grade, says which pixels carry the light's tint: a cast
 * makes other pixels look neutral, and would hide among them.
 */
function read(px: V3[], from = px) {
  const lab = px.map(displayToOklab);
  const src = from === px ? lab : from.map(displayToOklab);
  const y = Float64Array.from(px, luma);
  const L = Float64Array.from(lab, (c) => c[0]);
  const C = Float64Array.from(lab, (c) => Math.hypot(c[1], c[2]));
  const q = (a: Float64Array, p: number) => (quantiles(a, [p]) as [number])[0];
  const [l1, l25, l75, l99] = quantiles(
    Float64Array.from(src, (c) => c[0]),
    [0.01, 0.25, 0.75, 0.99],
  ) as [number, number, number, number];
  // The light's tint in a zone, times 100: a pixel counts less the more colour of its own it has.
  const tint = (lo: number, hi: number): [number, number] | undefined => {
    let [w, a, b] = [0, 0, 0];
    src.forEach((c, i) => {
      if (c[0] < lo || c[0] > hi) return;
      const k = Math.exp(-((Math.hypot(c[1], c[2]) / 0.05) ** 2));
      w += k;
      a += k * (lab[i] as V3)[1];
      b += k * (lab[i] as V3)[2];
    });
    return w > 0.002 * px.length ? [(100 * a) / w, (100 * b) / w] : undefined;
  };
  return {
    lab,
    y,
    L,
    C,
    q5: q(y, 0.05),
    q1: q(y, 0.01),
    q50: q(y, 0.5),
    q95: q(y, 0.95),
    q99: q(y, 0.99),
    shadows: tint(l1, l25),
    mids: tint(l25, l75),
    highs: tint(l75, l99),
    chroma: q(C, 0.95),
  };
}

/** The middle Oklab a and b of the pixels at `ix`. The median, so a red coat in a face's box doesn't count. */
const centre = (lab: V3[], ix: number[]): [number, number] => {
  const mid = (k: 1 | 2) =>
    (
      quantiles(
        Float64Array.from(ix, (i) => (lab[i] as V3)[k]),
        [0.5],
      ) as [number]
    )[0];
  return [mid(1), mid(2)];
};

/**
 * The checks on one shot: `before` as the grade got it, `after` as it left
 * it, the same pixels in the same order. `before` is a well-exposed picture
 * in the light it was lit with: exposure and the scene's light are judged
 * against it. How well a grade repairs a fault is `recovered`'s job.
 *
 * `face` says whose face a pixel is on, marked by hand: 1, 2 and so on, 0
 * for none. Without it skin is found by colour, which takes warm wood and
 * stone for skin too.
 */
export function gradeChecks(before: V3[], after: V3[], face?: (i: number) => number): Check[] {
  const [b, a] = [read(before), read(after, before)];
  const n = after.length;
  const share = (is: (i: number) => boolean) => {
    let c = 0;
    for (let i = 0; i < n; i++) if (is(i)) c++;
    return c / n;
  };
  const out: Check[] = [];
  const add = (about: Check["about"], name: string, ok: boolean | undefined, measured: string) =>
    out.push({ about, name, ok, measured });

  // ── Correct ──
  const clipped = share(
    (i) => Math.max(...(after[i] as V3)) >= 0.995 && Math.max(...(before[i] as V3)) < 0.97,
  );
  add("correct", "clipping", clipped <= 0.01, `${f(clipped * 100, 1)}% newly clipped`);
  const crushed = share((i) => (a.y[i] as number) <= 0.012 && (b.y[i] as number) > 0.035);
  add("correct", "crushing", crushed <= 0.01, `${f(crushed * 100, 1)}% newly crushed`);

  // Exposure against where the film's colourist takes a scene this bright.
  const aim = Math.max(0.02, 1.09 * b.q50 - 0.022);
  add(
    "correct",
    "exposure",
    a.q50 >= aim * 0.68 - 0.02 && a.q50 <= aim * 1.3 + 0.05,
    `median ${f(b.q50)} to ${f(a.q50)}, a colourist's about ${f(aim)}`,
  );

  // Followed from before the grade: a graded face can leave the video-skin
  // ellipse `isSkinRgb` knows, and most of the film's own do.
  const isSkin = (i: number) => (face ? face(i) > 0 : isSkinRgb(before[i] as V3));
  const skin = before.map((_, i) => i).filter(isSkin);
  const was = skin.length / n;
  const lit = b.mids && Math.hypot(...b.mids) > 4;
  if (was < 0.01 || lit) {
    add("correct", "skin", undefined, lit ? "the light is coloured" : "too little skin");
  } else {
    const [, c, h] = toLch([0, ...centre(a.lab, skin)]);
    // Yellow light yellows a face with the rest of the room.
    const most = 76 + 3 * Math.max(0, a.mids?.[1] ?? 0);
    add(
      "correct",
      "skin",
      h >= 40 && h <= most && c >= 0.027 && c <= 0.095,
      `hue ${f(h, 0)}° (40 to ${f(most, 0)}), chroma ${f(c, 3)} (0.027 to 0.095)`,
    );
  }

  // One face, one colour: a look that pushes shadows one way and highlights the other cuts it in two.
  // Each face on its own: two people differ, and one's shade against the other's light says nothing.
  const faces = face ? Map.groupBy(skin, face) : new Map<number, number[]>();
  const splits = [...faces.values()].flatMap((one) => {
    if (one.length < FACE_PIXELS) return [];
    const cuts = quantiles(
      Float64Array.from(one, (i) => b.y[i] as number),
      [0.05, 0.35, 0.65, 0.95],
    ) as [number, number, number, number];
    const half = (lo: number, hi: number) =>
      one.filter((i) => (b.y[i] as number) >= lo && (b.y[i] as number) <= hi);
    const [dark, light] = [half(cuts[0], cuts[1]), half(cuts[2], cuts[3])];
    const split = (lab: V3[]) => {
      const [d, l, c] = [centre(lab, dark), centre(lab, light), centre(lab, one)];
      return Math.hypot(d[0] - l[0], d[1] - l[1]) / Math.max(0.03, Math.hypot(...c));
    };
    return [[split(b.lab), split(a.lab)] as const];
  });
  if (splits.length)
    add(
      "correct",
      "one face, one colour",
      splits.every(([s0, s1]) => s1 <= Math.max(0.8, 1.7 * s0)),
      `${splits.map(([s0, s1]) => `${f(s0)} to ${f(s1)}`).join(", ")} between each face's dark and lit sides, over its colour`,
    );

  // Warm light carries some red with it, so the warmer the tint the more of it is allowed.
  const within = (t: [number, number] | undefined, red: number, yellow: number) =>
    !t ||
    (t[0] >= -3.3 && t[0] <= red + 0.32 * Math.max(0, t[1]) && t[1] >= -4.5 && t[1] <= yellow);
  add(
    "correct",
    "tint of blacks and whites",
    within(a.shadows, 1.4, 4.8) && within(a.highs, 2, 6.8),
    `blacks ${a.shadows?.map((v) => f(v, 1)) ?? "none"}, whites ${a.highs?.map((v) => f(v, 1)) ?? "none"} (green−/magenta+, blue−/yellow+)`,
  );
  // Lamplight and dusk are the scene. A grade that greys them out has thrown the light away.
  const own = b.mids && Math.abs(b.mids[1]) > 2.2 ? b.mids[1] : undefined;
  const now = a.mids?.[1];
  add(
    "correct",
    "the scene's light",
    own === undefined || now === undefined ? undefined : now / own >= 0.45 && now / own <= 2.6,
    own === undefined
      ? "neutral light"
      : `blue−/yellow+ ${f(own, 1)} to ${f(now ?? Number.NaN, 1)}`,
  );

  const rich = 0.048 + 0.49 * b.chroma;
  add(
    "correct",
    "colour kept",
    a.chroma >= 0.66 * rich,
    `95th percentile chroma ${f(b.chroma, 3)} to ${f(a.chroma, 3)}, film about ${f(rich, 3)}`,
  );

  // ── Good ──
  const wide = a.q95 - a.q5;
  const film = 0.288 + 0.67 * b.q95 - (0.019 + 0.56 * b.q5);
  add(
    "good",
    "contrast",
    wide >= film * 0.82 && wide <= film * 1.3,
    `${f(b.q95 - b.q5)} to ${f(wide)} between the 5th and 95th percentiles, film about ${f(film)}`,
  );
  add(
    "good",
    "blacks",
    a.q1 <= Math.max(0.045, 0.062 + 0.5 * b.q1) && a.q1 >= Math.min(b.q1, 0.018),
    `1st percentile ${f(b.q1, 3)} to ${f(a.q1, 3)}`,
  );
  const top = Math.max(0.68, (quantiles(a.L, [0.93]) as [number])[0]);
  const bright = Array.from(a.L.keys()).filter((i) => (a.L[i] as number) >= top);
  const roll =
    mean(bright.map((i) => a.C[i] as number)) / mean(bright.map((i) => b.C[i] as number));
  const glare = mean(bright.map((i) => a.C[i] as number));
  add(
    "good",
    "highlights roll off",
    bright.length < 0.004 * n || a.q99 < 0.78
      ? undefined
      : a.q99 <= 0.992 && (glare <= 0.045 || roll <= 1.2),
    `99th percentile ${f(a.q99)}, colour in the brightest ×${f(roll)}`,
  );
  // Subtractive colour: what's most colourful gets deeper, not lighter and louder.
  const cut = (quantiles(b.C, [0.93]) as [number])[0];
  const vivid = Array.from(b.C.keys()).filter((i) => (b.C[i] as number) >= Math.max(0.05, cut));
  const gain = mean(vivid.map((i) => a.C[i] as number)) / mean(vivid.map((i) => b.C[i] as number));
  add(
    "good",
    "colour density",
    vivid.length < 0.01 * n
      ? a.chroma <= 0.15
      : a.chroma <= 0.152 && (gain <= 1.38 || a.chroma <= 0.095),
    `vivid colours ×${f(gain)}, 95th percentile chroma ${f(a.chroma, 3)}`,
  );
  if (was >= 0.01 && was <= 0.6) {
    const rest = before.map((_, i) => i).filter((i) => !isSkin(i));
    const gap = (lab: V3[]) => {
      const [p, q] = [centre(lab, skin), centre(lab, rest)];
      return Math.hypot(p[0] - q[0], p[1] - q[1]);
    };
    const [g0, g1] = [gap(b.lab), gap(a.lab)];
    add(
      "good",
      "skin stands apart",
      g1 >= Math.min(0.024, g0 * 0.72),
      `${f(g0, 3)} to ${f(g1, 3)} between skin and the rest`,
    );
  } else add("good", "skin stands apart", undefined, "no one to set apart");
  return out;
}

/** Whether every check of one kind that applies passes. */
export const passes = (checks: Check[], about: Check["about"]) =>
  checks.every((c) => c.about !== about || c.ok !== false);

/** The mean ΔE2000 between two pictures, pixel by pixel. */
export const apart = (a: V3[], b: V3[]) =>
  mean(a.map((c, i) => deltaE2000(displayToLab(c), displayToLab(b[i] as V3))));

/**
 * How much of a camera fault a method takes out, 0 to 1: the same shot
 * graded with the fault and without, against how far apart they were. A
 * filter does the same thing to both, so it takes out nothing.
 */
export function recovered(clean: V3[], faulty: V3[], method: (px: V3[]) => V3[]): number {
  const was = apart(clean, faulty);
  return was < 0.5 ? 1 : 1 - apart(method(clean), method(faulty)) / was;
}
