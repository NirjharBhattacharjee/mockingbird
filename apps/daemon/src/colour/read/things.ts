/**
 * What somebody named in a picture, measured: the engine doesn't know a shirt
 * from a wall, and whoever sees the picture can't read a stop of blue off it.
 */
import {
  deltaE2000,
  displayToLab,
  displayToOklab,
  hueDelta,
  luma,
  toLch,
  toLinear,
} from "@mockingbird/grade/colour";
import { lightOf } from "@mockingbird/grade/film-read";
import type { V3 } from "@mockingbird/grade/inputs";
import { quantiles } from "@mockingbird/grade/stats";
import { BURNT, castOf, type Picture } from "./picture.ts";
import { type Box, boxAt, means } from "./strip.ts";

/** Something in a clip's picture: where, when, and the colour whoever sees it says it is, `white` and `grey` alike. */
export type Thing = {
  name: string;
  clip: string;
  x: number;
  y: number;
  at?: number;
  is?: string;
};

/**
 * A spot as one picture has it: its median colour, how far off neutral that is, and what's wrong with the reading.
 * One that's `uneven` has both light and dark in it: its luma is rough, and its cast is as sure as any.
 */
export type Spot = Record<"warm" | "green" | "light", number> & {
  rgb: V3;
  uneven: boolean;
  doubts: string[];
};

/** Under this a channel is mostly noise, and a level of it is a quarter of a stop. */
const DARK = 0.04;
/** How far the middle half of a plain thing's pixels may spread, in stops of warmth, of green and of light. */
const MIXED = { warm: 0.3, green: 0.12, light: 1 };
/** A vivid thing's least channel is all noise in stops, so its spread is the median ΔE2000 from its middle. */
const VIVID = 5;

/** The square a point means: a fortieth of the still's width, as `patch` reads it. */
export const squareAt = (p: Picture, at: { x: number; y: number }) =>
  boxAt(p, at, Math.max(2, Math.floor(p.w / 40)));

/** Whether a colour is near enough to grey to show what light it's in. */
export const pale = (c: V3) => Math.min(...c) >= 0.5 * Math.max(...c);

/**
 * The thing in `box` of `p`. `plain` when it's said to be white, grey or near it, so its reading is one of
 * the light. `off` takes a level of the camera's picture out of what its curve did near white (`unrolled`).
 */
export function spotIn(p: Picture, box: Box, plain: boolean, off = (v: number) => v): Spot {
  // In parts of two pixels across at least, in a tall still's 18 too: noise is gone, and an edge isn't.
  const px = means(p, Math.min(8, box.w), Math.min(8, box.h), box).map((v) => v / 255);
  const all = Array.from(
    { length: px.length / 3 },
    (_, i) => [...px.slice(i * 3, i * 3 + 3)] as V3,
  );
  const mid = (of: (c: V3) => number) => quantiles(all.map(of), [0.5])[0] as number;
  const half = (of: (c: V3) => number) => {
    const [lo = 0, hi = 0] = quantiles(all.map(of), [0.25, 0.75]);
    return hi - lo;
  };
  const rgb: V3 = [mid((c) => c[0]), mid((c) => c[1]), mid((c) => c[2])];
  const { warm, green } = lightOf(px.map(off));
  const doubts: string[] = [];
  if (Math.max(...rgb) >= BURNT) doubts.push("burnt out");
  else if (plain && Math.min(...rgb) < DARK) doubts.push("nearly black, so mostly noise");
  const spread = {
    warm: half((c) => lightOf(c).warm),
    green: half((c) => lightOf(c).green),
    light: half((c) => Math.log2(lightIn(c))),
  };
  const [lab, near] = [displayToLab(rgb), pale(rgb)];
  const many = near
    ? spread.warm > MIXED.warm || spread.green > MIXED.green
    : mid((c) => deltaE2000(displayToLab(c), lab)) > VIVID;
  if (many) doubts.push("more than one colour in the square");
  const uneven = near && !many && spread.light > MIXED.light;
  return { rgb, warm, green, light: Math.log2(lightIn(rgb.map(off) as V3)), uneven, doubts };
}

/** A colour's light, of 1, and never none. */
const lightIn = (c: V3) => Math.max(1e-5, luma(c.map((v) => toLinear(v)) as V3));

export const hexOf = (c: V3) =>
  `#${c
    .map((v) =>
      Math.round(255 * v)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
export const rgbOf = (hex: string) =>
  [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255) as V3;

export const apart = (a: V3, b: V3) => deltaE2000(displayToLab(a), displayToLab(b)).toFixed(1);

/** The hues, in OkLCh degrees, that a turn is said to be toward. */
const HUES: [number, string][] = [
  ...([
    [29, "red"],
    [70, "orange"],
    [110, "yellow"],
    [142, "green"],
  ] as [number, string][]),
  ...([
    [195, "cyan"],
    [264, "blue"],
    [328, "magenta"],
    [389, "red"],
  ] as [number, string][]),
];
/** The hue a colour at `h` is on its way to, turned by `d` degrees: not one it's as good as at already. */
function toward(h: number, d: number): string {
  const [at, way] = [h < 29 ? h + 360 : h, Math.sign(d)];
  const on = way > 0 ? HUES.find(([v]) => v > at + 15) : HUES.findLast(([v]) => v < at - 15);
  return (on ?? (way > 0 ? (HUES[1] as [number, string]) : (HUES[6] as [number, string])))[1];
}

/** How `c` differs from the colour it's said to be, in words: in light, and if `hue` in colourfulness and hue. */
export function differs(c: V3, is: V3, hue = true): string {
  const [a, b] = [toLch(displayToOklab(is)), toLch(displayToOklab(c))];
  const stops = Math.log2(lightIn(c) / lightIn(is));
  const more = b[1] / Math.max(1e-4, a[1]);
  const turn = hueDelta(a[2], b[2]);
  const said = [
    Math.abs(stops) >= 0.1 &&
      `${Math.abs(stops).toFixed(1)} stops ${stops > 0 ? "lighter" : "darker"}`,
    hue &&
      Math.abs(b[1] - a[1]) >= 0.01 &&
      `${more > 1 ? `${more.toFixed(1)}x as` : `${Math.round(100 * (1 - more))}% less`} colourful`,
    hue &&
      Math.min(a[1], b[1]) > 0.02 &&
      Math.abs(turn) >= 4 &&
      `hue ${Math.abs(turn).toFixed(0)}° toward ${toward(a[2], turn)}`,
  ].filter(Boolean);
  return said.join(", ");
}

/**
 * How far a thing is off neutral, or off the pale colour it's said to be, as `cast` takes it. `off` is
 * what its reading was taken back through (`spotIn`): its own colour went into the same curve.
 */
export function castAt(s: Spot, is: string, off = (v: number) => v): ReturnType<typeof castOf> {
  const from = is.startsWith("#") ? lightOf(rgbOf(is).map(off)) : { warm: 0, green: 0 };
  return castOf({ warm: s.warm - from.warm, green: s.green - from.green });
}

/** How `b` reads against `a`, the same thing in another clip, in stops. */
export function against(a: Spot, b: Spot): string {
  const by = (v: number, plus: string, minus: string) =>
    Math.abs(v) < 0.03 ? "" : `${Math.abs(v).toFixed(2)} ${v > 0 ? plus : minus}`;
  const said = [
    by(b.warm - a.warm, "warmer", "bluer"),
    by(b.green - a.green, "greener", "more magenta"),
    by(b.light - a.light, "lighter", "darker"),
  ];
  return said.filter(Boolean).join(", ") || "the same";
}

/** How near neutral things in one light read to each other, in stops: as near as one light's own pixels do (`sameLight`). */
const ALIKE = { warm: 0.3, green: 0.12 };
/**
 * Neutral things of one clip in groups that read alike, the biggest first. What a camera did is on all
 * of them, so a thing that isn't with the rest has a tint of its own or stands in another light.
 */
export function alike<T extends Pick<Spot, "warm" | "green">>(things: T[]): T[][] {
  const groups: T[][] = [];
  for (let left = things; left.length; ) {
    const within = (v: number, from: number, wide: number) => v >= from && v <= from + wide;
    const from = left.flatMap((a) =>
      left.map((b) =>
        left.filter(
          (t) => within(t.warm, a.warm, ALIKE.warm) && within(t.green, b.green, ALIKE.green),
        ),
      ),
    );
    const most = from.reduce((a, b) => (b.length > a.length ? b : a));
    groups.push(most);
    left = left.filter((t) => !most.includes(t));
  }
  return groups;
}

/** The middle of some readings, as `cast` takes it. */
export function middleOf(some: Pick<Spot, "warm" | "green">[]): ReturnType<typeof castOf> {
  const of = (k: "warm" | "green") =>
    quantiles(
      some.map((s) => s[k]),
      [0.5],
    )[0] as number;
  return castOf({ warm: of("warm"), green: of("green") });
}
