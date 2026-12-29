/**
 * A camera's curve flattens colour toward white: a cast that shows whole in the
 * mid tones is three quarters there at 0.87, and under half from 0.94. What takes
 * a cast out has to fade the same way, or a white banner the cast hardly touched
 * comes out the other colour. The same goes for light: pulled down, burnt white
 * goes grey, and lifted, what was white already burns.
 */
import { luma } from "./colour.ts";
import type { V3 } from "./inputs.ts";

/** The display level it starts at, and how much of a change in light is left at white: 12 clips no one graded (docs/COLOUR_FILM.md). */
const [KNEE, LEFT] = [0.65, 0.3];

/** The level of a colour's least channel that starts to make it a white, and that makes it all one (docs/COLOUR_FILM.md). */
const [PALE, WHITE] = [0.8, 1];
/** How much of a move of `by` stops, which ended at `to`, was past neutral: all of it when it began there. */
const past = (to: number, by: number) => Math.min(Math.max(0, by), Math.max(Math.min(0, by), to));

/** Each channel's display level through most cameras' roll-off, `amount` of it, and back out of it. Nothing for none. */
export function rolloffOf(amount: number) {
  if (!amount) return;
  // What's left of a change falls in a straight line from the knee, a - b × v, and these are that line solved.
  const b = (amount * (1 - LEFT)) / (1 - KNEE);
  const a = 1 + b * KNEE;
  return {
    on(x: number): number {
      if (x <= KNEE) return x;
      const u = KNEE * (x / KNEE) ** a;
      return (a * u) / (1 + b * u);
    },
    off: (v: number): number => (v <= KNEE ? v : KNEE * (v / (a - b * v) / KNEE) ** (1 / a)),
    /**
     * `light`, once a white balance has moved it `warm` and `green` stops, with a white among
     * it held: `least` is the display level its least channel had. A burnt cloud has no cast
     * left to take out, so as far as the move took it past neutral it comes back, luma kept.
     */
    hold(light: V3, least: number, warm: number, green: number): void {
      if (least <= PALE) return;
      const t = Math.min(1, (least - PALE) / (WHITE - PALE));
      const near = amount * t * t * (3 - 2 * t);
      const [r, g, bl] = light.map(Math.log2) as V3;
      const w = near * past(r - bl, warm);
      const gr = near * past(g - (r + bl) / 2, green);
      const k: V3 = [2 ** (gr / 3 - w / 2), 2 ** ((-2 * gr) / 3), 2 ** (gr / 3 + w / 2)];
      const was = luma(light);
      for (const i of [0, 1, 2] as const) light[i] *= k[i];
      const same = was / luma(light);
      for (const i of [0, 1, 2] as const) light[i] *= same;
    },
  };
}
