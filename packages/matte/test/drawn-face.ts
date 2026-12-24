type V3 = [number, number, number];
export const [W, H] = [320, 180];

/**
 * A `W`x`H` frame, 0 to 1, with a face drawn from ellipses, `r` pixels from
 * its middle to its cheek, so no picture of a person is needed. `light` times
 * the face's own colours puts it in shade, and `wall` is what's behind it.
 */
export function drawnFace(cx: number, cy: number, r: number, light = 1, wall = 0.45): Float32Array {
  const rgb = new Float32Array(W * H * 3).fill(wall);
  const blob = (x0: number, y0: number, rx: number, ry: number, c: V3, soft = 0.15) => {
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const d = Math.hypot((x - cx - x0 * r) / (rx * r), (y - cy - y0 * r) / (ry * r));
        const a = Math.min(1, Math.max(0, (1 - d) / soft));
        for (const [k, v] of c.entries()) {
          const i = (y * W + x) * 3 + k;
          rgb[i] = (rgb[i] as number) * (1 - a) + v * light * a;
        }
      }
  };
  blob(0, -0.35, 1.05, 1.1, [0.12, 0.08, 0.06]); // hair
  blob(0, 2.1, 1.6, 1.1, [0.2, 0.25, 0.4]); // shoulders
  blob(0, 1.1, 0.4, 0.6, [0.62, 0.44, 0.35]); // neck
  blob(0, 0, 0.8, 1.1, [0.78, 0.58, 0.47]);
  for (const s of [-0.33, 0.33]) {
    blob(s, -0.1, 0.2, 0.11, [0.55, 0.38, 0.3], 0.6); // socket, white, iris, brow
    blob(s, -0.1, 0.15, 0.075, [0.95, 0.93, 0.9]);
    blob(s, -0.1, 0.07, 0.075, [0.1, 0.06, 0.05]);
    blob(s, -0.33, 0.22, 0.05, [0.2, 0.13, 0.1], 0.6);
  }
  blob(0, 0.22, 0.14, 0.1, [0.6, 0.42, 0.34], 0.8); // nose, mouth
  blob(0, 0.55, 0.28, 0.09, [0.65, 0.28, 0.27], 0.4);
  return rgb;
}
