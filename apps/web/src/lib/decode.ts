/** Kr and Kb of each YUV matrix a browser names (VideoColorSpace's `matrix`). */
const K: Record<string, [number, number]> = {
  bt709: [0.2126, 0.0722],
  bt470bg: [0.299, 0.114],
  smpte170m: [0.299, 0.114],
  "bt2020-ncl": [0.2627, 0.0593],
};

/** RGB from YCbCr (Y 0 to 1, Cb and Cr -0.5 to 0.5) with a matrix's Kr and Kb, and back. */
const toRgb = ([kr, kb]: [number, number], [y = 0, cb = 0, cr = 0]: number[]) => {
  const [r, b] = [y + 2 * (1 - kr) * cr, y + 2 * (1 - kb) * cb];
  return [r, (y - kr * r - kb * b) / (1 - kr - kb), b];
};
const toYuv = ([kr, kb]: [number, number], [r = 0, g = 0, b = 0]: number[]) => {
  const y = kr * r + (1 - kr - kb) * g + kb * b;
  return [y, (b - y) / (2 * (1 - kb)), (r - y) / (2 * (1 - kr))];
};

export type Decode = { fix: number[]; shift: number[] };

/**
 * The affine change from RGB as the browser decoded a file (`matrix`,
 * `full` range, as its VideoFrame says) to RGB as the engine reads it
 * (`inputDecode` in packages/grade/src/bake.ts): BT.2020 for Apple Log,
 * BT.709 for the rest, and video range for log whatever the file's tag
 * (#620, #633). `fix` is a column-major 3x3, as WebGL takes it.
 */
export function decodeFix(input: string, matrix: string | null, full: boolean): Decode {
  const from = K[matrix ?? ""] ?? K.bt709;
  const to = (input === "applelog" ? K["bt2020-ncl"] : K.bt709) as [number, number];
  const fullTo = input === "rec709" ? full : false;
  // 8-bit codes: Y = y * sy + oy, C = c * sc + 128.
  const [sy, oy, sc] = full ? [255, 0, 255] : [219, 16, 224];
  const [ty, toy, tc] = fullTo ? [255, 0, 255] : [219, 16, 224];
  const map = (rgb: number[]) => {
    const [y = 0, cb = 0, cr = 0] = toYuv(from as [number, number], rgb);
    return toRgb(to, [(y * sy + oy - toy) / ty, (cb * sc) / tc, (cr * sc) / tc]);
  };
  const shift = map([0, 0, 0]);
  const cols = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ].map((e) => map(e).map((v, i) => v - (shift[i] ?? 0)));
  return { fix: cols.flat(), shift };
}
