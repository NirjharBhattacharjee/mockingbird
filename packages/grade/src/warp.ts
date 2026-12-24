/**
 * Colour warps, the grade's last colour step (docs/COLOUR.md §2): "this
 * colour becomes that one", as a colourist drags a point in Resolve's Color
 * Warper. What's near the colour in hue and strength goes with it, less the
 * further off it is, and greys don't move, so a face can be put right
 * without tinting the wall behind it.
 */
import { displayToOklab, toLch } from "./colour.ts";
import { WARP } from "./index.ts";
import type { V3 } from "./inputs.ts";
import { fitGamut } from "./secondary.ts";

const hex = (s: string) => [0, 2, 4].map((i) => Number.parseInt(s.slice(i, i + 2), 16) / 255);
/** Oklab a and b with the light divided out: a face's lit side and its shadow side read the same. */
const flat = ([L, a, b]: V3): [number, number] => [a / Math.max(0.05, L), b / Math.max(0.05, L)];
/** How far a warp reaches, of its colour's distance from grey, and at most. */
const [REACH, MOST] = [0.5, 0.09];

/** The warps in `text` as one function on a display colour, or undefined when there are none. */
export function warpOf(text: string): ((c: V3) => V3) | undefined {
  const pairs = text.trim().split(/\s+/).filter(Boolean);
  if (!pairs.length) return;
  const moves = pairs.map((p) => {
    const [, a, b] = p.match(WARP) as [string, string, string];
    const [from, to] = [displayToOklab(hex(a) as V3), displayToOklab(hex(b) as V3)];
    const [x, y] = flat(from);
    const reach = Math.min(MOST, REACH * Math.hypot(x, y));
    const [u, v] = flat(to);
    // What a grey would get, taken off everyone, so a grey gets nothing.
    const grey = Math.exp(-(x * x + y * y) / (2 * reach * reach));
    return { x, y, reach, grey, dx: u - x, dy: v - y, light: to[0] / Math.max(0.05, from[0]) };
  });
  return (c) => {
    const lab = displayToOklab(c);
    const [x, y] = flat(lab);
    let [dx, dy, light] = [0, 0, 1];
    for (const m of moves) {
      const near = Math.exp(-((x - m.x) ** 2 + (y - m.y) ** 2) / (2 * m.reach ** 2));
      const w = Math.max(0, (near - m.grey) / (1 - m.grey));
      dx += w * m.dx;
      dy += w * m.dy;
      light *= m.light ** w;
    }
    const L = lab[0] * light;
    return fitGamut(toLch([L, (x + dx) * L, (y + dy) * L]));
  };
}
