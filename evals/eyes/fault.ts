/**
 * What a camera set wrong does to a picture (evals/README.md): the display
 * curve and a camera's soft shoulder are undone, each channel gets more or
 * less light, and the shoulder and the curve go back on, then it clips.
 */
import type { V3 } from "../../packages/grade/src/inputs.ts";

/** Stops: warmth (red over blue), green (over red and blue), and light. */
export type Fault = { warm: number; green: number; exposure: number };
export const NONE: Fault = { warm: 0, green: 0, exposure: 0 };

/** Light under `KNEE` is as it was; from there it bends, and what's `TOP` times the rest of the way over it is white. */
const [KNEE, TOP] = [0.5, 8];

const bend = (x: number) => {
  if (x <= KNEE) return x;
  const t = (x - KNEE) / (1 - KNEE);
  return t >= TOP ? 1 : KNEE + ((1 - KNEE) * t * (1 + t / TOP ** 2)) / (1 + t);
};
const unbend = (y: number) => {
  if (y <= KNEE) return y;
  const f = (y - KNEE) / (1 - KNEE);
  return (
    KNEE + ((1 - KNEE) * (f - 1 + Math.sqrt((1 - f) ** 2 + (4 * f) / TOP ** 2)) * TOP ** 2) / 2
  );
};

/** What `f` multiplies the light of red, green and blue by. A cast alone leaves a grey's luma as it was. */
export function gains({ warm, green, exposure }: Fault): V3 {
  const k: V3 = [2 ** (warm / 2 - green / 3), 2 ** ((2 * green) / 3), 2 ** (-warm / 2 - green / 3)];
  const y = 0.2126 * k[0] + 0.7152 * k[1] + 0.0722 * k[2];
  return k.map((v) => (v / y) * 2 ** exposure) as V3;
}

/** One channel's display value, 0 to 1, once its light was `gain` times what it was. */
export const through = (v: number, gain: number) =>
  Math.min(1, Math.max(0, bend(unbend(v ** 2.4) * gain))) ** (1 / 2.4);

export const planted = (c: V3, f: Fault): V3 => {
  const k = gains(f);
  return c.map((v, i) => through(v, k[i] as number)) as V3;
};

/** `f` as a 1D `.cube`: each channel on its own, fine enough that no step of its own shows. */
export function cube(f: Fault, size = 4096): string {
  const rows = Array.from({ length: size }, (_, i) => {
    const v = i / (size - 1);
    return planted([v, v, v], f)
      .map((x) => x.toFixed(7))
      .join(" ");
  });
  return `LUT_1D_SIZE ${size}\n${rows.join("\n")}\n`;
}
