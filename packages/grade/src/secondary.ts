/**
 * The grade's Oklab stages (docs/COLOUR.md §2, steps 7 and 8): the colour
 * wheels, the hue and saturation curves, then vibrance, in one trip into
 * Oklab and back. A colour they push out of gamut has its chroma reduced
 * until it fits, so its hue holds instead of clipping channel by channel.
 */

import {
  displayToOklab,
  hueDelta,
  oklabToLinear,
  SKIN_HUE,
  toDisplay,
  toLch,
  zoneWeights,
} from "./colour.ts";
import { curveOf } from "./curve.ts";
import type { Grade } from "./index.ts";
import type { V3 } from "./inputs.ts";

const clamp = (v: number) => Math.min(1, Math.max(0, v));
const WHEELS = ["shadowA", "shadowB", "midA", "midB", "highA", "highB"] as const;

/**
 * A hue curve: x wraps round, so its points are repeated one turn either
 * side and joined with `curveOf`'s never-overshooting curve.
 */
export function hueCurveOf(text: string): ((x: number) => number) | undefined {
  const pts = text.trim().split(/\s+/).filter(Boolean);
  if (!pts.length) return;
  const all = [-1, 0, 1].flatMap((o) =>
    pts.map((p) => p.split("/").map(Number) as [number, number]).map(([x, y]) => [x + o, y]),
  );
  // A point at 1 is the next turn's point at 0: keep the first of the two.
  const rising = all.filter((p, i) => i === 0 || (p[0] as number) > (all[i - 1]?.[0] as number));
  return curveOf(rising.map(([x, y]) => `${x}/${y}`).join(" "));
}

/** Whether every Oklab stage is at its default, so the trip is skipped. */
export const oklabOff = (g: Grade) =>
  WHEELS.every((k) => !g[k]) &&
  !g.hueHue.trim() &&
  !g.hueSat.trim() &&
  !g.hueLuma.trim() &&
  !g.lumaSat.trim() &&
  !g.satSat.trim() &&
  !g.vibrance;

const inGamut = (c: V3) =>
  c[0] >= -1e-7 &&
  c[0] <= 1 + 1e-7 &&
  c[1] >= -1e-7 &&
  c[1] <= 1 + 1e-7 &&
  c[2] >= -1e-7 &&
  c[2] <= 1 + 1e-7;

/**
 * OkLCh to display, with its chroma reduced by bisection until it's in gamut;
 * L is kept to 0-1. Tested in linear light, which is in 0-1 exactly when the
 * display signal is. 12 halvings leave the chroma within 1/4096 of the edge.
 * The hue's cosine and sine are worked out once, not at each halving (#619).
 */
export function fitGamut([L, C, h]: V3): V3 {
  const t = (h * Math.PI) / 180;
  const [l, cos, sin] = [clamp(L), Math.cos(t), Math.sin(t)];
  const at = (k: number) => oklabToLinear([l, C * k * cos, C * k * sin]);
  let lin = at(1);
  if (!inGamut(lin)) {
    let [lo, hi] = [0, 1];
    for (let i = 0; i < 12; i++) {
      const m = (lo + hi) / 2;
      if (inGamut(at(m))) lo = m;
      else hi = m;
    }
    lin = at(lo);
  }
  return [toDisplay(lin[0]), toDisplay(lin[1]), toDisplay(lin[2])];
}

/** How much of vibrance a hue gets: skin's hue 30%, 25° away from it all of it. */
const spare = (h: number) => 1 - 0.7 * Math.max(0, 1 - Math.abs(hueDelta(SKIN_HUE, h)) / 25);

/** The Oklab stages of `g` as one function on a display colour (clipped to 0-1 first). */
export function oklabStages(g: Grade): (c: V3) => V3 {
  const wheels = WHEELS.some((k) => g[k]);
  const [hh, hs, hl] = [hueCurveOf(g.hueHue), hueCurveOf(g.hueSat), hueCurveOf(g.hueLuma)];
  const [ls, ss] = [curveOf(g.lumaSat), curveOf(g.satSat)];
  const v = g.vibrance / 100;
  return (c) => {
    const lab = displayToOklab([clamp(c[0]), clamp(c[1]), clamp(c[2])]);
    if (wheels) {
      const w = zoneWeights(lab[0], g.zoneBalance);
      lab[1] += w[0] * g.shadowA + w[1] * g.midA + w[2] * g.highA;
      lab[2] += w[0] * g.shadowB + w[1] * g.midB + w[2] * g.highB;
    }
    // Every secondary curve reads the colour as it came in.
    const [L0, C0, h0] = toLch(lab);
    const x = h0 / 360;
    let [L, C, h] = [L0, C0, h0];
    if (hh) h += (hh(x) - 0.5) * 120;
    if (hs) C *= 2 * hs(x);
    if (ls) C *= 2 * ls(L0);
    if (ss) C *= 2 * ss(Math.min(1, C0 / 0.32));
    if (hl) L += (hl(x) - 0.5) * 0.4 * Math.min(1, C0 / 0.1);
    if (v) C *= 1 + v * (1 - Math.min(1, C / 0.32)) ** 2 * spare(h);
    return fitGamut([L, C, h]);
  };
}
