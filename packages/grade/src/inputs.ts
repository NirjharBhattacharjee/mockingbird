/**
 * Each camera's log curve and gamut, from the maker's published formula,
 * as constants: no file, no download. `decode` takes the value ffmpeg's
 * lut3d sees (the file's video-range code value stretched to 0-1) and gives
 * scene-linear light with 18% grey at 0.18. `toRec709` takes the camera's
 * gamut to linear Rec.709 primaries; every gamut here is D65, so no white
 * adaptation is needed.
 */
import type { GradeInput } from "./index.ts";

type Xy = [number, number];
export type V3 = [number, number, number];
export type Mat = [V3, V3, V3];

/** A 10-bit code value as a fraction of 1023, from the 0-1 a video-range file decodes to. */
const code = (v: number) => (64 + 876 * v) / 1023;

/** Sony S-Log3 (S-Log3 technical summary, v1.0): grey at code value 420. */
function slog3(v: number): number {
  const x = code(v) * 1023;
  return x >= 171.2102946929
    ? 10 ** ((x - 420) / 261.5) * (0.18 + 0.01) - 0.01
    : ((x - 95) * 0.01125) / (171.2102946929 - 95);
}

/** Panasonic V-Log (V-Log/V-Gamut reference manual): grey at code value 433. */
function vlog(v: number): number {
  const x = code(v);
  return x < 0.181 ? (x - 0.125) / 5.6 : 10 ** ((x - 0.598206) / 0.241514) - 0.00873;
}

/**
 * Canon Log 3 (Canon Log gamma curves white paper, v1.2): its formula runs
 * on the full 0-1 signal, which is what a video-range file decodes to, and
 * gives light where 0.18 reflectance is 0.2, hence the 0.9. Grey at code value 351.
 */
function clog3(x: number): number {
  const y =
    x < 0.04076162
      ? -(10 ** ((0.07623209 - x) / 0.42889912) - 1) / 14.98325
      : x <= 0.105357102
        ? (x - 0.073059361) / 2.3069815
        : (10 ** ((x - 0.069886632) / 0.42889912) - 1) / 14.98325;
  return y * 0.9;
}

/** ARRI LogC3 at EI 800 (ALEXA log C curve, usage in VFX): grey at code value 400. */
function logc3(v: number): number {
  const t = code(v);
  return t > 5.367655 * 0.010591 + 0.092809
    ? (10 ** ((t - 0.385537) / 0.24719) - 0.052272) / 5.555556
    : (t - 0.092809) / 5.367655;
}

/** Apple Log (Apple Log profile white paper, 2023), on the 0-1 signal: grey at 0.4883. */
function applelog(p: number): number {
  const [r0, rt, c] = [-0.05641088, 0.01, 47.28711236];
  const [beta, gamma, delta] = [0.00964052, 0.08550479, 0.69336945];
  if (p >= c * (rt - r0) ** 2) return 2 ** ((p - delta) / gamma) - beta;
  return p > 0 ? Math.sqrt(p / c) + r0 : r0;
}

/** Each input's decode, the value lut3d sees to scene-linear light. */
export const DECODE: Record<Exclude<GradeInput, "rec709">, (v: number) => number> = {
  slog3,
  vlog,
  clog3,
  logc3,
  applelog,
};

/** Each gamut's red, green and blue primaries (CIE xy), from the same documents. */
const PRIMARIES: Record<GradeInput, [Xy, Xy, Xy]> = {
  rec709: [
    [0.64, 0.33],
    [0.3, 0.6],
    [0.15, 0.06],
  ],
  slog3: [
    [0.766, 0.275],
    [0.225, 0.8],
    [0.089, -0.087],
  ],
  vlog: [
    [0.73, 0.28],
    [0.165, 0.84],
    [0.1, -0.03],
  ],
  clog3: [
    [0.74, 0.27],
    [0.17, 1.14],
    [0.08, -0.1],
  ],
  logc3: [
    [0.684, 0.313],
    [0.221, 0.848],
    [0.0861, -0.102],
  ],
  applelog: [
    [0.708, 0.292],
    [0.17, 0.797],
    [0.131, 0.046],
  ],
};
const D65: Xy = [0.3127, 0.329];

const row3 = (f: (i: 0 | 1 | 2) => number): V3 => [f(0), f(1), f(2)];
/** `m` times the column `v`. */
export const apply = (m: Mat, v: V3): V3 =>
  row3((r) => m[r][0] * v[0] + m[r][1] * v[1] + m[r][2] * v[2]);
const mul = (a: Mat, b: Mat): Mat =>
  a.map((row) => row3((c) => row[0] * b[0][c] + row[1] * b[1][c] + row[2] * b[2][c])) as Mat;

function inverse([[a, b, c], [d, e, f], [g, h, i]]: Mat): Mat {
  const [A, B, C] = [e * i - f * h, f * g - d * i, d * h - e * g];
  const det = a * A + b * B + c * C;
  const m: Mat = [
    [A, c * h - b * i, b * f - c * e],
    [B, a * i - c * g, c * d - a * f],
    [C, b * g - a * h, a * e - b * d],
  ];
  return m.map((r) => r.map((v) => v / det)) as Mat;
}

/** RGB to XYZ for a gamut with these primaries and a D65 white (SMPTE RP 177). */
function toXyz(p: [Xy, Xy, Xy]): Mat {
  const xyz = ([x, y]: Xy): V3 => [x / y, 1, (1 - x - y) / y];
  const [r, g, b] = p.map(xyz) as Mat;
  const m: Mat = [
    [r[0], g[0], b[0]],
    [r[1], g[1], b[1]],
    [r[2], g[2], b[2]],
  ];
  const s = apply(inverse(m), xyz(D65));
  return m.map((row) => row3((j) => row[j] * s[j])) as Mat;
}

const FROM_709 = inverse(toXyz(PRIMARIES.rec709));

/** Each input's gamut to linear Rec.709, as a 3x3 matrix. */
export const TO_709 = Object.fromEntries(
  Object.entries(PRIMARIES).map(([k, p]) => [k, mul(FROM_709, toXyz(p))]),
) as Record<GradeInput, Mat>;
