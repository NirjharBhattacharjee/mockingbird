/** Synthetic frames for the reference match's tests. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gradePixel, type Lut, parseCube } from "../src/bake.ts";
import { fromLch, oklabToDisplay } from "../src/colour.ts";
import { GRADE_DEFAULTS, type Grade, type MatchResult, type Samples } from "../src/index.ts";
import type { V3 } from "../src/inputs.ts";
import { random } from "../src/stats.ts";

export const W = 128;
export const H = 72;

const clamp = (v: number) => Math.min(0.98, Math.max(0.02, v));

/**
 * A frame: a grey ramp, a skin patch, a grid of colour patches and a hue
 * band, with light noise; `dominant` fills the lower half with that
 * display colour, as sand or sky would.
 */
export function frame(seed: number, dominant?: V3, skin = true): Float32Array {
  const rand = random(seed);
  const patches = Array.from(
    { length: 32 },
    () => [0.1 + 0.8 * rand(), 0.1 + 0.8 * rand(), 0.1 + 0.8 * rand()] as V3,
  );
  const skinRgb = oklabToDisplay(fromLch([0.68, 0.075, 45]));
  const out = new Float32Array(W * H * 3);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let c: V3;
      if (y < 10) c = [x / (W - 1), x / (W - 1), x / (W - 1)].map((v) => 0.02 + 0.96 * v) as V3;
      else if (y < 16) c = oklabToDisplay(fromLch([0.45 + 0.4 * (x / W), 0.1, (x / W) * 360]));
      else if (skin && y < 30 && x < 24) c = skinRgb;
      else if (dominant && y >= 36) c = dominant;
      else c = patches[Math.floor(x / 16) + 8 * Math.floor((y - 16) / 14)] ?? [0.5, 0.5, 0.5];
      for (let k = 0; k < 3; k++)
        out[(y * W + x) * 3 + k] = clamp((c[k] as number) + 0.02 * (rand() - 0.5));
    }
  return out;
}

/** Frames as `Samples`, one shot each unless `shots` says. */
export function samplesOf(frames: Float32Array[], shots = frames.map((_, i) => i)): Samples {
  const rgb = new Float32Array(frames.reduce((a, f) => a + f.length, 0));
  let at = 0;
  for (const f of frames) {
    rgb.set(f, at);
    at += f.length;
  }
  return { rgb, width: W, height: H, shots };
}

/** `s` through grade `g` (and `look`), pixel by pixel with `gradePixel`. */
export function gradeSamples(s: Samples, g: Partial<Grade>, look?: Lut): Samples {
  const full = { ...GRADE_DEFAULTS, ...g } as Grade;
  const rgb = new Float32Array(s.rgb.length);
  for (let i = 0; i < rgb.length; i += 3)
    rgb.set(
      gradePixel([s.rgb[i] as number, s.rgb[i + 1] as number, s.rgb[i + 2] as number], full, look),
      i,
    );
  return { ...s, rgb };
}

export const look = (name: string) =>
  parseCube(
    readFileSync(
      join(
        import.meta.dir,
        "..",
        "..",
        "..",
        "plugin",
        "skills",
        "color-grade",
        "luts",
        `${name}.cube`,
      ),
      "utf8",
    ),
  );

/** `s` as the render would grade it with the match's result. */
export function rendered(s: Samples, r: MatchResult): Samples {
  const g = { ...GRADE_DEFAULTS, ...r.grade } as Grade;
  const lib = r.cube ? parseCube(r.cube) : undefined;
  const rgb = new Float32Array(s.rgb.length);
  for (let i = 0; i < rgb.length; i += 3)
    rgb.set(gradePixel([s.rgb[i], s.rgb[i + 1], s.rgb[i + 2]] as V3, g, undefined, lib), i);
  return { ...s, rgb };
}
