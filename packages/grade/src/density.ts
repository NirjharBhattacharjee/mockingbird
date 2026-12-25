/**
 * Film density, part of the grade's step 7 (docs/COLOUR.md §2). A screen makes
 * colour by adding light; film makes it with dyes that take light away, and
 * each dye takes a little of its neighbours' too. So a vivid colour on film
 * gets deeper and darker where video gets louder: leaves go quiet, reds go
 * deep, a sky settles, and greys and whites don't move.
 */
import { luma } from "./colour.ts";
import type { V3 } from "./inputs.ts";

/**
 * How much of its neighbours each channel takes on, at 1, and how much light
 * the dyes cost a colour, by how far apart its channels are. Fitted to 133
 * shots from two finished films (docs/COLOUR_FILM.md) with the hues held.
 * Kodak's 2383 print stock is as near the films, but it turns leaves 7
 * degrees toward orange and yellows 11.
 */
const RG = 0.02;
const GR = 0.14;
const GB = 0.01;
const BR = 0.08;
const BG = 0.09;
const COST = 0.07;
/** Keeps the ratios small where a channel is at nothing, near black or in a colour as vivid as a screen goes: a pool stays blue, not black. */
const TOE = 0.15;
/** And where the dyes run out: a phone's summer sky, its channels three times further apart than a face's, would go navy. */
const SOFT = 0.5;
/** What each channel weighs in `luma`. */
const LUMA: V3 = [0.2126, 0.7152, 0.0722];

/**
 * `c`, a display colour, with its dyes mixed by `s`. Mixing densities is
 * mixing logarithms, so each channel is scaled by its ratio to the other
 * two: a grey's are all 1, and it comes back exactly.
 */
export function density(c: V3, s: number): V3 {
  const r = Math.log(Math.max(0, c[0]) + TOE);
  const g = Math.log(Math.max(0, c[1]) + TOE);
  const b = Math.log(Math.max(0, c[2]) + TOE);
  const far = Math.max(r, g, b) - Math.min(r, g, b);
  const cost = COST * far;
  const k = s / (1 + far / SOFT);
  return [
    c[0] * Math.exp(k * (RG * (g - r) - cost)),
    c[1] * Math.exp(k * (GR * (r - g) + GB * (b - g) - cost)),
    c[2] * Math.exp(k * (BR * (r - b) + BG * (g - b) - cost)),
  ];
}

/**
 * `c`, a colour `was` after a curve on each channel, with `k` of its hue and
 * its colour put back. Contrast on each channel alone turns a blue sky cyan
 * and grass olive, so the middle channel goes back to where it sat between
 * the other two, and the lowest comes up by the light that costs. But where
 * the curve flattens, near white, it squeezes the channels together and a
 * light sky goes white: film holds the colour there and gets denser, so the
 * lowest stays at least as far below the highest as it was, as a share of it.
 */
export function holdColour(c: V3, was: V3, k: number): void {
  const lo = was[0] <= was[1] && was[0] <= was[2] ? 0 : was[1] <= was[2] ? 1 : 2;
  const hi = was[0] >= was[1] && was[0] >= was[2] ? 0 : was[1] >= was[2] ? 1 : 2;
  if (lo === hi || was[hi] - was[lo] < 1e-6) return;
  const mid = (3 - lo - hi) as 0 | 1 | 2;
  const at = (was[mid] - was[lo]) / (was[hi] - was[lo]);
  // How much of the light goes by the lowest channel, now that it carries the middle one with it.
  const share = LUMA[lo] + LUMA[mid] * (1 - at);
  const low = (luma(c) - c[hi] * (1 - share)) / share;
  c[lo] += k * (Math.max(0, Math.min(low, (c[hi] * was[lo]) / was[hi])) - c[lo]);
  c[mid] += k * (c[lo] + (c[hi] - c[lo]) * at - c[mid]);
}
