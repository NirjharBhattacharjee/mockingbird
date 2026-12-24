import { describe, expect, test } from "bun:test";
import { type Face, GRADE_DEFAULTS } from "@mockingbird/grade";
import { pixels } from "@mockingbird/grade/film-read";
import type { Seen } from "../src/colour/see.ts";
import { isWindow, windowOn } from "../src/colour/window.ts";
import { checkEffects } from "../src/effects/filters.ts";
import type { Mask } from "../src/effects/masks.ts";

const [W, H] = [64, 36];
const SHADE = [0.3, 0.2, 0.17];

/** A shot of a bright wall, half a second a frame, and the faces in each frame: their middles and how wide they are. */
function shot(frames: { x: number; y: number; w: number }[][], skin = SHADE): Seen {
  const rgb = new Float32Array(frames.length * W * H * 3).fill(0.9);
  const faces: Face[] = frames.flatMap((some, frame) =>
    some.map(({ x, y, w }) => {
      const h = (1.3 * w * W) / H;
      const f = { frame, x: x - w / 2, y: y - h / 2, w, h };
      for (let j = Math.floor(f.y * H); j < (f.y + f.h) * H; j++)
        for (let i = Math.floor(f.x * W); i < (f.x + f.w) * W; i++)
          if (i >= 0 && i < W && j >= 0 && j < H) rgb.set(skin, ((frame * H + j) * W + i) * 3);
      return f;
    }),
  );
  const px = pixels({ rgb, width: W, height: H, shots: frames.map(() => 0), faces });
  return { px, size: "1920x1080", frames: frames.length, every: 0.5 } as unknown as Seen;
}
const on = (s: Seen, stops = 1.5) => windowOn(s, GRADE_DEFAULTS, stops);
const at = (x: number, w = 0.15) => [{ x, y: 0.4, w }];

describe("a window of light", () => {
  test("goes round a face that stays put, wide and soft, and is an effect a clip can have", () => {
    const w = on(shot([at(0.3), at(0.31), at(0.3), at(0.29)]));
    expect(w?.follows).toBe(false);
    const m = w?.effect.mask as Required<Mask>;
    expect(m.x + m.w / 2).toBeCloseTo(0.3, 2);
    expect(m.w).toBeWithin(2.5 * 0.15, 3.2 * 0.15);
    expect(m.feather).toBeCloseTo(0.075, 2);
    expect(checkEffects([w?.effect], "effects")).toHaveLength(1);
    expect(isWindow(w?.effect as never)).toBe(true);
    expect(isWindow({ name: "grade", gammaM: 1.2, mask: m })).toBe(false);
    // A stop and a half of light, in display luma.
    expect((w?.is ?? 0) / (w?.was ?? 1)).toBeCloseTo(2 ** (1.5 / 2.4), 2);
  });

  test("follows one that walks, by a smooth path, a missed frame or not", () => {
    const w = on(shot([at(0.2), at(0.3), [], at(0.5), at(0.6), at(0.7)]));
    expect(w?.follows).toBe(true);
    const m = w?.effect.mask as Required<Mask>;
    // Each frame is the middle of its half second.
    expect(m.path.map((p) => p.at)).toEqual([0.25, 0.75, 1.75, 2.25, 2.75]);
    const xs = m.path.map((p) => p.x);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    expect(checkEffects([w?.effect], "effects")).toHaveLength(1);
  });

  test("stays round two people when one of them is missed for a moment", () => {
    const [both, one] = [[...at(0.25), ...at(0.75)], at(0.75)];
    const w = on(shot([both, one, both, both, one, both]));
    expect(w?.follows).toBe(false);
    const m = w?.effect.mask as Required<Mask>;
    expect(m.x + m.w / 2).toBeCloseTo(0.5, 2);
  });

  test("isn't made for a crowd, for nobody, or for somebody who's hardly there", () => {
    expect(on(shot([at(0.3, 0.02), at(0.3, 0.02)]))).toBeUndefined();
    expect(on(shot([[], []]))).toBeUndefined();
    expect(on(shot([at(0.3), [], [], [], [], []]))).toBeUndefined();
  });

  test("makes nobody lighter than a well-lit face", () => {
    const w = on(shot([at(0.3), at(0.3)], [0.5, 0.36, 0.3]), 2.5);
    expect(w?.is).toBeCloseTo(0.66, 2);
    const lit = on(shot([at(0.3), at(0.3)], [0.86, 0.66, 0.56]), 2.5);
    expect(lit?.is).toBe(lit?.was as number);
  });
});
