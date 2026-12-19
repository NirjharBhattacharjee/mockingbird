/**
 * The reference match by region (#574, docs/COLOUR_MATCH.md §2): after the
 * global numbers, the background's colour in shadows, midtones and
 * highlights with the colour wheels, and skin followed through the grade
 * for the global match's skin hue stage. The global match moves a backdrop and a face
 * by the same numbers; these move each toward its own part of the reference.
 * Vivid pixels (a blue suit) are in neither, so their colour stays the clip's.
 * Each pixel's region is decided once, on the clip as read, and followed
 * through every try: a graded face can leave skin's locus, and a warmed
 * backdrop can enter it.
 */
import { gradePixel } from "./bake.ts";
import type { Fit } from "./balance.ts";
import { type BalanceRead, SKIN_FULL } from "./balance-read.ts";
import { displayToOklab, fromLch, isSkinRgb, skinWeight, toLch, zoneWeights } from "./colour.ts";
import { GRADE_RANGES, type Grade } from "./index.ts";
import type { V3 } from "./inputs.ts";
import { VIVID } from "./metrics.ts";

/** Each pixel's region: background, skin or a vivid object. */
export const BACKGROUND = 0;
export const SKIN = 1;
const OBJECT = 2;

const colourAt = (rgb: ArrayLike<number>, i: number) =>
  [rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]] as V3;

/** The region of each pixel of `rgb` (display, three numbers a pixel). */
export function regionsOf(rgb: ArrayLike<number>): Uint8Array {
  const n = Math.floor(rgb.length / 3);
  return Uint8Array.from({ length: n }, (_, i) => {
    const c = colourAt(rgb, i);
    if (isSkinRgb(c)) return SKIN;
    return toLch(displayToOklab(c))[1] > VIVID ? OBJECT : BACKGROUND;
  });
}

/** A zone's background colour: its share of the picture (by zone weight) and mean Oklab a and b. */
export type Zone = { share: number; a: number; b: number };

export type RegionRead = {
  /** Shadows, midtones, highlights, as the colour wheels weight them. */
  zones: [Zone, Zone, Zone];
  /** Skin's share, and its mean colour's OkLCh chroma and hue, when it has any. */
  skin?: { share: number; C: number; hue: number };
};

/** `rgb` read by region, each pixel's region from `regions` (`regionsOf` on the picture as it came). */
export function readRegions(rgb: ArrayLike<number>, regions: Uint8Array): RegionRead {
  const n = regions.length;
  const sums = [0, 1, 2].map(() => ({ w: 0, a: 0, b: 0 }));
  let [skins, a, b] = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const kind = regions[i];
    if (kind === OBJECT) continue;
    const lab = displayToOklab(colourAt(rgb, i));
    if (kind === SKIN) {
      [skins, a, b] = [skins + 1, a + lab[1], b + lab[2]];
      continue;
    }
    zoneWeights(lab[0]).forEach((w, k) => {
      const s = sums[k] as { w: number; a: number; b: number };
      [s.w, s.a, s.b] = [s.w + w, s.a + w * lab[1], s.b + w * lab[2]];
    });
  }
  const zones = sums.map((s) => ({
    share: s.w / Math.max(1, n),
    a: s.w ? s.a / s.w : 0,
    b: s.w ? s.b / s.w : 0,
  })) as RegionRead["zones"];
  if (!skins) return { zones };
  const [, C, hue] = toLch([0, a / skins, b / skins]);
  return { zones, skin: { share: skins / n, C, hue } };
}

/** A zone counts in full from this share of the picture; under it, by its share. */
const ZONE_FULL = 0.1;

/**
 * How far `cur`'s skin is from `ref`'s on a and b (chroma and hue, not
 * lightness), as the bench reads it; 0 when either has none.
 */
export function skinGap(ref: RegionRead, cur: RegionRead): number {
  if (!(ref.skin && cur.skin)) return 0;
  const [, ra, rb] = fromLch([0, ref.skin.C, ref.skin.hue]);
  const [, ca, cb] = fromLch([0, cur.skin.C, cur.skin.hue]);
  return Math.hypot(ra - ca, rb - cb);
}

/**
 * How far `cur`'s background is from `ref`'s, zone by zone, and its skin
 * from `ref`'s on a and b, in the global distance's units.
 */
export function regionDistance(ref: RegionRead, cur: RegionRead): number {
  const skins = Math.min(ref.skin?.share ?? 0, cur.skin?.share ?? 0);
  let d = SKIN_WEIGHT * Math.min(1, skins / SKIN_FULL) * skinGap(ref, cur);
  for (let k = 0; k < 3; k++) {
    const [r, c] = [ref.zones[k] as Zone, cur.zones[k] as Zone];
    const weight = Math.min(1, Math.min(r.share, c.share) / ZONE_FULL);
    d += WHEEL_WEIGHT * weight * Math.hypot(r.a - c.a, r.b - c.b);
  }
  return d;
}

/** Against `distance`'s weights, where a channel mean off by 0.01 costs 0.02. */
const WHEEL_WEIGHT = 4;

/**
 * Skin's a/b gap, at full share: a face off by one JND (0.02) costs 0.24,
 * as a cast of 0.12 on one channel mean does. At 4 the NASA interview's
 * face still drifted (1.2 to 1.6 JND), at 12 it stays where the global
 * match left it (1.5).
 */
const SKIN_WEIGHT = 12;

const WHEEL = GRADE_RANGES.shadowA;
const clampWheel = (v: number) => Math.min(WHEEL.max, Math.max(WHEEL.min, v));
const r4 = (v: number) => Number(v.toFixed(4));

/** The settings the wheels stage sets. */
export const WHEEL_KEYS = ["shadowA", "shadowB", "midA", "midB", "highA", "highB"] as const;

/**
 * `g` on a colour as read, with its colour wheels left out of skin: a skin
 * colour gets the grade without them, by how skin-like it is (`skinWeight`).
 * The wheels are fitted to the background, and on a talking head they'd
 * tint the face with it. A match is baked to a LUT, so this needs no setting.
 */
export function spared(g: Grade): (c: V3) => V3 {
  if (WHEEL_KEYS.every((k) => !g[k])) return (c) => gradePixel(c, g);
  const bare = { ...g, ...Object.fromEntries(WHEEL_KEYS.map((k) => [k, 0])) } as Grade;
  return (c) => {
    const [out, s] = [gradePixel(c, g), skinWeight(c)];
    if (!s) return out;
    const off = gradePixel(c, bare);
    return out.map((v, i) => v + s * ((off[i] as number) - v)) as V3;
  };
}

/** `px` (display RGB, three numbers a pixel) through `spared(g)`. */
export function sparedAll(px: ArrayLike<number>, g: Grade): Float64Array {
  const f = spared(g);
  const out = new Float64Array(px.length);
  for (let i = 0; i < px.length; i += 3) out.set(f(colourAt(px, i / 3)), i);
  return out;
}

/** The read a region stage fits from: the global one and the regions. */
export type Read = BalanceRead & { regions: RegionRead };

const KEYS = [
  ["shadowA", "shadowB"],
  ["midA", "midB"],
  ["highA", "highB"],
] as const;

/** Each zone's background a and b onto the reference's with its colour wheel. */
export function wheels(ref: RegionRead): Fit<Read> {
  return ({ regions }, now) => {
    const moves = KEYS.map(([ka, kb], k) => {
      const [r, c] = [ref.zones[k] as Zone, regions.zones[k] as Zone];
      const on = Math.min(r.share, c.share) > 0.01;
      return [ka, kb, on ? r.a - c.a : 0, on ? r.b - c.b : 0] as const;
    });
    if (moves.every(([, , da, db]) => Math.hypot(da, db) < 0.002)) return;
    return (s) =>
      Object.fromEntries(
        moves.flatMap(([ka, kb, da, db]) => [
          [ka, r4(clampWheel((now[ka] ?? 0) + da * s))],
          [kb, r4(clampWheel((now[kb] ?? 0) + db * s))],
        ]),
      ) as Partial<Grade>;
  };
}
