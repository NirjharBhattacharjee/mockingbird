/**
 * Film finishing (#563, docs/COLOUR.md §7): halation, bloom, diffusion,
 * vignette, grain and sharpening as ffmpeg filters after the grade's LUT, on
 * its 16-bit RGB (`gbrp16le`).
 *
 * `finishFilter` is spliced into a comma chain (`...,lut3d,<finish>,scale=...`),
 * so it starts with a filter, may hold labelled `;` chains in between, and
 * ends in a chain that has no output label: whatever follows it joins on with
 * a comma. Every label starts with the caller's tag, so two clips in one
 * graph never share one, and nothing in it changes between runs: noise has a
 * fixed seed, masks are closed forms of the pixel's place.
 */
import type { FinishSettings } from "./index.ts";

export type FinishContext = {
  /** The picture's width in pixels where the filters run: radii are fractions of it. */
  width: number;
  /** Keeps graph labels apart between clips in one graph; stable across runs. */
  tag: string;
};

const MAX = 65535;
/** The 16-bit value that reads as 0.5 once 8-bit noise is added to it. */
const MID = 32896;
/** The display gamma the grade works in (`gradePixel`): "in light" is this power. */
const GAMMA = 2.4;

const n = (v: number) => String(Number(v.toPrecision(5)));
/** A gblur sigma, held to the 1024 ffmpeg allows. ponytail: a 4K bloom at full radius blurs less than asked; scale down, blur and scale up if that shows. */
const sigma = (v: number) => n(Math.min(1024, v));
/** A `lutrgb` with one expression per channel, in `val` (0-65535). */
const lut = (r: string, g = r, b = r) => `lutrgb=r='${r}':g='${g}':b='${b}'`;
/** What's left of `val` above `t` (0-1), put back on 0-1. */
const above = (t: number) => `clip((val-${n(t * MAX)})*${n(1 / Math.max(1 - t, 0.001))},0,${MAX})`;
const scaled = (k: number) => `clip(val*${n(k)},0,${MAX})`;

/**
 * Halation: highlights blurred wider in red than in blue, tinted, added back. The radii, 1.4 to 1
 * to 0.7 for red, green and blue, are Deep Analog's (Mu 2026, arxiv.org/abs/2608.14702).
 */
function halation(f: FinishSettings, w: number, l: (s: string) => string): string {
  const s = f.halationRadius * w;
  const hue = f.halationHue / 60;
  return [
    `split${l("0")}${l("1")}`,
    `${l("0")}${lut(above(f.halationThreshold))},gblur=sigma=${sigma(s * 1.4)}:planes=4,gblur=sigma=${sigma(s)}:planes=1,gblur=sigma=${sigma(s * 0.7)}:planes=2,${lut(scaled(f.halation * 1.5), scaled(f.halation * 1.5 * hue), "0")}${l("2")}`,
    `${l("1")}${l("2")}blend=all_mode=addition`,
  ].join(";");
}

/** Bloom: highlights through Gaussians at 1, 2 and 4 sigma, weighted 1, 0.5, 0.25, screened on. */
function bloom(f: FinishSettings, w: number, l: (s: string) => string): string {
  const s = f.bloomRadius * w;
  const a = f.bloom;
  return [
    `split${l("0")}${l("1")}`,
    `${l("0")}${lut(above(f.bloomThreshold))},split=3${l("2")}${l("3")}${l("4")}`,
    `${l("2")}gblur=sigma=${sigma(s)},${lut(scaled(a))}${l("5")}`,
    `${l("3")}gblur=sigma=${sigma(s * 2)},${lut(scaled(a * 0.5))}${l("6")}`,
    `${l("4")}gblur=sigma=${sigma(s * 4)},${lut(scaled(a * 0.25))}${l("7")}`,
    `${l("5")}${l("6")}blend=all_mode=addition${l("8")}`,
    `${l("8")}${l("7")}blend=all_mode=addition${l("9")}`,
    `${l("1")}${l("9")}blend=all_mode=screen`,
  ].join(";");
}

/** Diffusion: the picture mixed toward a blur of itself, most where it's bright. */
function diffusion(f: FinishSettings, w: number, l: (s: string) => string): string {
  const weight = `clip((val-${n(0.25 * MAX)})*${n(1 / 0.75)},0,${MAX})*${n(f.diffusion)}`;
  return [
    `split=3${l("0")}${l("1")}${l("2")}`,
    `${l("1")}gblur=sigma=${sigma(f.diffusionRadius * w)}${l("3")}`,
    `${l("2")}format=gray16le,lutyuv=y='${weight}',format=gbrp16le${l("4")}`,
    `${l("0")}${l("3")}${l("4")}maskedmerge`,
  ].join(";");
}

/**
 * Vignette: the picture times a gain in light, so in the display's power a
 * factor of (1 + amount * t)^(1/2.4). The mask is a function of the pixel's
 * place, drawn at an eighth of the size (it's smooth) and scaled up to the
 * picture's. Darkening multiplies by it; lightening adds the picture times
 * the gain's excess (under 1: the gain tops out at 1.34). `blend`'s modes run
 * about 100x faster than its expressions. ponytail: scale2ref is deprecated in
 * newer ffmpeg; `scale` with a second input replaces it where that exists.
 */
function vignette(f: FinishSettings, l: (s: string) => string): string {
  const r = f.vignetteRoundness;
  const d =
    r === 0
      ? "ld(2)"
      : r > 0
        ? `${n(1 - r)}*ld(2)+${n(r)}*ld(3)`
        : `${n(1 + r)}*ld(2)+${n(-r)}*ld(4)`;
  const edge = Math.max(f.vignetteFeather, 0.02);
  const dark = f.vignette < 0;
  const gain = `pow(1${dark ? "-" : "+"}${n(Math.abs(f.vignette))}*ld(5)*ld(5)*(3-2*ld(5)),${n(1 / GAMMA)})`;
  const mask = [
    `st(0,(2*X+1)/W-${n(2 * f.vignetteX)})`,
    `st(1,(2*Y+1)/H-${n(2 * f.vignetteY)})`,
    "st(2,sqrt((ld(0)*ld(0)+ld(1)*ld(1))/2))",
    "st(3,hypot(ld(0)*W,ld(1)*H)/hypot(W,H))",
    "st(4,max(abs(ld(0)),abs(ld(1))))",
    `st(5,clip((${d}-${n(f.vignetteSize)})/${n(edge)},0,1))`,
    `${MAX}*${dark ? gain : `(${gain}-1)`}`,
  ].join(";");
  return [
    `split${l("0")}${l("1")}`,
    `${l("0")}format=gray16le,scale=iw/8:ih/8,geq=lum='${mask}'${l("2")}`,
    `${l("2")}${l("1")}scale2ref=w=iw:h=ih${l("3")}${l("4")}`,
    `${l("3")}format=gbrp16le${l("5")}`,
    dark
      ? `${l("4")}${l("5")}blend=all_mode=multiply`
      : [
          `${l("4")}split${l("6")}${l("7")}`,
          `${l("6")}${l("5")}blend=all_mode=multiply${l("8")}`,
          `${l("7")}${l("8")}blend=all_mode=addition`,
        ].join(";"),
  ].join(";");
}

/**
 * Grain: a field of fixed-seed noise round a flat grey (luma noise, the same
 * in all three channels, and colour noise, one per channel), blurred to the
 * grain's size, added to the picture in proportion to 4x(1-x): 1 in the
 * mids, 0.19 at 0.05 and at 0.95. Strongest in the mids is how AV1's film grain has it (Norkin).
 */
function grain(f: FinishSettings, w: number, l: (s: string) => string): string {
  const c = f.grainColor;
  const size = (f.grainSize * w) / 1920;
  // Grain at a pixel or less is the noise itself; bigger grain is blurred noise.
  const sigma = size - 0.5 < 0.6 ? 0 : (size - 0.5) / 2;
  // What's left of the noise's standard deviation after the blur: a fit to gblur's measured, within 10% from sigma 0.3 to 4.
  const q = 1 / Math.sqrt(1 + (sigma / 0.4) ** 2);
  // Noise at strength 100 has a standard deviation of 0.1134 of the range; averaged over three channels, 0.5774 of that.
  // Luma and colour noise share the variance, so any grainColor has the same total: amount 1 is 0.1 at mid grey.
  const LUMA = 1 / Math.sqrt(3);
  const k = (f.grain * 0.1) / (LUMA * 0.1134) / q;
  // The seed is the filter's own (`all_seed`; ffmpeg ignores a channel's), the channels differ by themselves.
  const noise = (s: number, seed: number) => `noise=alls=${n(s)}:allf=t+u:all_seed=${seed}`;
  const mean = `colorchannelmixer=${["rr", "rg", "rb", "gr", "gg", "gb", "br", "bg", "bb"].map((m) => `${m}=0.3333`).join(":")}`;
  const field = [
    lut(String(MID)),
    // The same noise in all three channels: noise on each, averaged.
    ...(c < 1 ? [noise(100 * Math.sqrt(1 - c), 7), mean] : []),
    ...(c > 0 ? [noise(100 * LUMA * Math.sqrt(c), 11)] : []),
    ...(sigma ? [`gblur=sigma=${n(sigma)}`] : []),
  ].join(",");
  // blend's expressions are ~100x slower than its modes, so the shaping is a multiply of the noise's two halves by 4x(1-x), added and taken off.
  const half = (e: string) => `lutrgb=r='${e}':g='${e}':b='${e}'`;
  const gain = scaled(k);
  return [
    `split=3${l("0")}${l("1")}${l("2")}`,
    `${l("2")}${half(`4*val*(1-val/${MAX})`)},split${l("3")}${l("4")}`,
    `${l("1")}${field},split${l("5")}${l("6")}`,
    `${l("5")}${half(`clip(val-${MID},0,${MAX})`)}${l("7")}`,
    `${l("6")}${half(`clip(${MID}-val,0,${MAX})`)}${l("8")}`,
    `${l("7")}${l("3")}blend=all_mode=multiply,${half(gain)}${l("9")}`,
    `${l("8")}${l("4")}blend=all_mode=multiply,${half(gain)}${l("10")}`,
    `${l("0")}${l("9")}blend=all_mode=addition${l("11")}`,
    `${l("11")}${l("10")}blend=all_mode=subtract`,
  ].join(";");
}

/** Sharpen: an unsharp mask on the luma, through 16-bit BT.709 YUV and back. */
function sharpen(f: FinishSettings, w: number): string {
  const m = Math.min(23, Math.max(3, 2 * Math.floor((5 * w) / 1920 / 2) + 1));
  return [
    "scale=out_color_matrix=bt709:out_range=pc",
    "format=yuv444p16le",
    `unsharp=${m}:${m}:${n(f.sharpen)}:${m}:${m}:0`,
    "scale=in_color_matrix=bt709:in_range=pc",
    "format=gbrp16le",
  ].join(",");
}

/** The filters for `f`, `""` when every amount is 0. */
export function finishFilter(f: FinishSettings, { width, tag }: FinishContext): string {
  const label = (e: string) => (s: string) => `[${tag}_${e}${s}]`;
  return [
    f.halation && halation(f, width, label("h")),
    f.bloom && bloom(f, width, label("b")),
    f.diffusion && diffusion(f, width, label("d")),
    f.vignette && vignette(f, label("v")),
    f.grain && grain(f, width, label("g")),
    f.sharpen && sharpen(f, width),
  ]
    .filter(Boolean)
    .join(",");
}
