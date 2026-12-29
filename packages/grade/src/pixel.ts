/**
 * A grade as maths: one colour through it, and it as a `.cube`'s text
 * (docs/COLOUR.md §2). No I/O; `bake.ts` keeps what it makes.
 */
import { cdl, cdlOff } from "./cdl.ts";
import { curveOf } from "./curve.ts";
import { density, holdColour } from "./density.ts";
import { type Grade, SMALL } from "./index.ts";
import { apply, DECODE, TO_709, type V3 } from "./inputs.ts";
import { type Lut, sample } from "./lut.ts";
import { rolloffOf } from "./rolloff.ts";
import { oklabOff, oklabStages } from "./secondary.ts";
import { tone, toneCurve, toneOff } from "./tone.ts";
import { warpOf } from "./warp.ts";

/** The display transform for log footage: scene light to display light, `WHITE` (5 stops over grey) reaching 1. */
const WHITE = 6;
const filmic = (x: number) => (x <= 0 ? 0 : (x * (1 + x / WHITE ** 2)) / (1 + x));

/**
 * A level of a picture back to where its light adds up, which is where a cast went in and is
 * taken out: out of the roll-off most cameras have, or of what `filmic` does to a log input.
 */
export function unrolled(input: Grade["input"]): (v: number) => number {
  const camera = rolloffOf(1);
  if (input === "rec709" && camera) return camera.off;
  const scene = (y: number) =>
    (WHITE ** 2 * (y - 1 + Math.sqrt((1 - y) ** 2 + (4 * y) / WHITE ** 2))) / 2;
  return (v) => scene(v ** 2.4) ** (1 / 2.4);
}

const C = [0, 1, 2] as const;
const clamp = (v: number) => Math.min(1, Math.max(0, v));

/**
 * What `gradePixel` builds once a grade: each stage's function, absent when it's at its
 * default, and each channel's lift, gain, gamma and offset, so a point reads no setting
 * by a name it has to put together (#619).
 */
type Stages = {
  cdl: boolean;
  tone?: (y: number) => number;
  master?: (x: number) => number;
  curves: (((x: number) => number) | undefined)[];
  oklab?: (c: V3) => V3;
  warp?: (c: V3) => V3;
  /** The white balance gains, and 2 to the exposure. */
  gains: V3;
  norm: number;
  ev: number;
  /** Light in and out of the camera's own roll-off, when `rolloff` says so. */
  rolloff: ReturnType<typeof rolloffOf>;
  lift: V3;
  gain: V3;
  gamma: V3;
  offset: V3;
};
const built = new WeakMap<Grade, Stages>();
function stagesOf(g: Grade): Stages {
  let s = built.get(g);
  if (!s) {
    const [k, m] = [g.temperature / 100, g.tint / 100];
    const gains: V3 = [2 ** (0.5 * k), 2 ** (-0.5 * m), 2 ** (-0.5 * k)];
    const ch = ["R", "G", "B"] as const;
    s = {
      cdl: !cdlOff(g),
      tone: toneOff(g) ? undefined : toneCurve(g),
      master: curveOf(g.curve),
      curves: [curveOf(g.curveR), curveOf(g.curveG), curveOf(g.curveB)],
      oklab: oklabOff(g) ? undefined : oklabStages(g),
      warp: warpOf(g.warp),
      gains,
      norm: 0.2126 * gains[0] + 0.7152 * gains[1] + 0.0722 * gains[2],
      ev: 2 ** g.exposure,
      rolloff: g.input === "rec709" ? rolloffOf(g.rolloff) : undefined,
      lift: ch.map((c) => g.liftM + g[`lift${c}`]) as V3,
      gain: ch.map((c) => g.gainM * g[`gain${c}`]) as V3,
      gamma: ch.map((c) => g.gammaM * g[`gamma${c}`]) as V3,
      offset: ch.map((c) => g.offsetM + g[`offset${c}`]) as V3,
    };
    built.set(g, s);
  }
  return s;
}

/**
 * One colour (0-1 RGB as lut3d sees it) through `g`, in the fixed order of
 * docs/COLOUR.md §2: input to scene light, exposure, temperature and tint,
 * the display transform (log inputs only), the CDL, lift, gain, gamma and
 * offset, contrast about the pivot, the tone sliders, curves, film density,
 * the colour wheels, the hue and saturation curves, vibrance, saturation, the
 * clip, the library LUT (`lib`), the look, the colour warps. A setting at its default is skipped, so the
 * identity grade is exactly the identity. `g` is read once: don't change it
 * between calls.
 */
export function gradePixel(rgb: V3, g: Grade, look?: Lut, lib?: Lut): V3 {
  const st = stagesOf(g);
  // Loops over one array, never `map`: a 65-point bake is 274,625 points (#619).
  let c: V3 = [rgb[0], rgb[1], rgb[2]];
  const log = g.input !== "rec709";
  const light = g.exposure !== 0 || g.temperature !== 0 || g.tint !== 0;
  if (log || light) {
    const { rolloff } = st;
    if (rolloff) for (const i of C) c[i] = rolloff.off(c[i]);
    if (g.input === "rec709") for (const i of C) c[i] **= 2.4;
    else {
      const decode = DECODE[g.input];
      c = apply(TO_709[g.input], [decode(c[0]), decode(c[1]), decode(c[2])]);
    }
    if (light) {
      for (const i of C) c[i] = (c[i] * st.gains[i] * st.ev) / st.norm;
      rolloff?.hold(c, Math.min(...rgb), g.temperature / 100, -g.tint / 200);
    }
    for (const i of C) c[i] = (log ? filmic(c[i]) : Math.max(0, c[i])) ** (1 / 2.4);
    if (rolloff) for (const i of C) c[i] = rolloff.on(c[i]);
  }
  if (st.cdl) c = cdl(c, g);
  for (const i of C) {
    let v = c[i];
    const [lift, gain, gamma, offset] = [st.lift[i], st.gain[i], st.gamma[i], st.offset[i]];
    if (lift) v += lift * (1 - v);
    if (gain !== 1) v *= gain;
    if (gamma !== 1 && v > 0) v **= 1 / gamma;
    if (offset) v += offset;
    if (g.contrast !== 1) v = (v - g.pivot) * g.contrast + g.pivot;
    c[i] = v;
  }
  if (st.tone) c = tone(c, st.tone);
  const { master, curves } = st;
  if (master) {
    const was: V3 = [clamp(c[0]), clamp(c[1]), clamp(c[2])];
    for (const i of C) c[i] = master(was[i]);
    if (g.density) holdColour(c, was, Math.min(1, g.density));
  }
  for (const i of C) {
    const f = curves[i];
    if (f) c[i] = f(clamp(c[i]));
  }
  if (g.density) c = density(c, g.density);
  if (st.oklab) c = st.oklab(c);
  if (g.saturation !== 1) {
    const y = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    for (const i of C) c[i] = y + g.saturation * (c[i] - y);
  }
  for (const i of C) c[i] = clamp(c[i]);
  if (lib && g.lutMix) mix(c, sample(lib, c), g.lutMix);
  if (look && g.lookMix) mix(c, sample(look, c), g.lookMix);
  return st.warp ? st.warp(c) : c;
}

/** `c` moved `amount` of the way to `to`. */
function mix(c: V3, to: V3, amount: number): void {
  for (const i of C) c[i] = c[i] + amount * (to[i] - c[i]);
}

/** `g` as a `.cube`'s text, a blue plane at a time, so a server can answer others between two. */
export function* planes(g: Grade, look?: Lut, size = SMALL, lib?: Lut): Generator<string> {
  yield `TITLE "mockingbird grade"\nLUT_3D_SIZE ${size}\n`;
  const n = size - 1;
  for (let b = 0; b <= n; b++) {
    let rows = "";
    for (let gr = 0; gr <= n; gr++)
      for (let r = 0; r <= n; r++) {
        const [x, y, z] = gradePixel([r / n, gr / n, b / n], g, look, lib);
        rows += `${fixed(x)} ${fixed(y)} ${fixed(z)}\n`;
      }
    yield rows;
  }
}

/** `g` as a `.cube`'s text, `size` points a side; `lib` is its library LUT, read. */
export const cube = (g: Grade, look?: Lut, size = SMALL, lib?: Lut): string =>
  [...planes(g, look, size, lib)].join("");

/** `v.toFixed(6)`, with the clipped ends (every clipped channel) said at once. */
const fixed = (v: number) => (v === 0 ? "0.000000" : v === 1 ? "1.000000" : v.toFixed(6));
