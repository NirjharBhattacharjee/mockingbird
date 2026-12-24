/**
 * A picture as a film grade reads it (docs/COLOUR_FILM.md): where its tones
 * sit, the tint of its light in the shadows, mids and highlights, how
 * colourful it is, its skin and its leaves.
 */
import { displayToOklab, isSkinRgb, luma, SKIN_MIN, toLch } from "./colour.ts";
import type { V3 } from "./inputs.ts";
import { quantiles } from "./stats.ts";

/** The luma percentiles the tone curve is fitted at. */
const QS = [0.01, 0.05, 0.25, 0.5, 0.75, 0.95, 0.99];

/** A tint: Oklab a and b, times 100. */
export type Tint = [number, number];
export type FilmRead = {
  /** Luma at `QS`. */
  q: number[];
  /** The tint of the near-neutral pixels in each zone; undefined where there are none. */
  shadows?: Tint;
  mids?: Tint;
  highs?: Tint;
  /** The 95th percentile of OkLCh chroma. */
  chroma: number;
  /** The share that's green as leaves are. */
  green: number;
  /** Skin's share, and its median OkLCh hue, chroma and luma. */
  skin?: { share: number; hue: number; chroma: number; luma: number };
};

/**
 * The pixels a picture is read by, picked once on the picture as it came and
 * followed through every try. Picking again after a grade would lose a face
 * that left the video-skin ellipse, and let a cast hide among the pixels it
 * made neutral.
 */
type Pick = { skin: number[]; zones: { i: number[]; w: number[] }[] };

export function pick(rgb: ArrayLike<number>): Pick {
  const n = Math.floor(rgb.length / 3);
  const lab = Array.from({ length: n }, (_, i) => displayToOklab(at(rgb, i)));
  const cuts = quantiles(
    Float64Array.from(lab, (c) => c[0]),
    [0.01, 0.25, 0.75, 0.99],
  );
  const found = lab.flatMap((_, i) => (isSkinRgb(at(rgb, i)) ? [i] : []));
  const skin = found.length >= SKIN_MIN * n ? found : [];
  const face = new Set(skin);
  const zones = [0, 1, 2].map((z) => {
    const i = lab.flatMap((c, k) =>
      c[0] >= (cuts[z] as number) && c[0] <= (cuts[z + 1] as number) ? [k] : [],
    );
    // Near-neutral pixels carry the light's tint, a red coat doesn't: a pixel counts less the more colour it has.
    const w = i.map((k) => {
      const [, a, b] = lab[k] as V3;
      return Math.exp(-((Math.hypot(a, b) / 0.05) ** 2));
    });
    // Skin has a colour of its own. Before a green wall it's the most neutral thing there, and says nothing of the light.
    const sum = (of: boolean) =>
      w.reduce((s, v, j) => s + (face.has(i[j] as number) === of ? v : 0), 0);
    if (sum(true) > sum(false)) for (const [j, k] of i.entries()) if (face.has(k)) w[j] = 0;
    return { i, w };
  });
  return { skin, zones };
}

const at = (rgb: ArrayLike<number>, i: number) =>
  [rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]] as V3;

/** `rgb`, display RGB three numbers a pixel, as the film grade reads it. */
export function readFilm(rgb: ArrayLike<number>, by = pick(rgb)): FilmRead {
  const n = Math.floor(rgb.length / 3);
  const lab = Array.from({ length: n }, (_, i) => displayToOklab(at(rgb, i)));
  const [shadows, mids, highs] = by.zones.map(({ i, w }): Tint | undefined => {
    const all = w.reduce((s, k) => s + k, 0);
    if (all < 0.002 * n) return undefined;
    const sum = (c: 1 | 2) => i.reduce((s, k, j) => s + (w[j] as number) * (lab[k] as V3)[c], 0);
    return [(100 * sum(1)) / all, (100 * sum(2)) / all];
  });
  const middle = (of: (i: number) => number) =>
    (quantiles(Float64Array.from(by.skin, of), [0.5]) as [number])[0];
  const mid = (c: 1 | 2) => middle((i) => (lab[i] as V3)[c]);
  const [, chroma, hue] = by.skin.length ? toLch([0, mid(1), mid(2)]) : [];
  return {
    q: quantiles(
      Float64Array.from(lab, (_, i) => luma(at(rgb, i))),
      QS,
    ),
    shadows,
    mids,
    highs,
    chroma: (
      quantiles(
        Float64Array.from(lab, (c) => Math.hypot(c[1], c[2])),
        [0.95],
      ) as [number]
    )[0],
    green:
      lab.filter((c) => Math.hypot(c[1], c[2]) > 0.035 && Math.abs(toLch(c)[2] - 128) < 23).length /
      n,
    skin:
      hue === undefined || chroma === undefined
        ? undefined
        : { share: by.skin.length / n, hue, chroma, luma: middle((i) => luma(at(rgb, i))) },
  };
}
