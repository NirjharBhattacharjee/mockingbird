/** A `.cube` 3D LUT: read from its text, and looked up between its points. */
import type { V3 } from "./inputs.ts";

/** A parsed `.cube`: `size` points a side, red changing fastest. */
export type Lut = { size: number; data: Float64Array };

export function parseCube(text: string): Lut {
  const size = Number(text.match(/^LUT_3D_SIZE\s+(\d+)/m)?.[1]);
  const rows = text.split("\n").filter((l) => /^\s*[-\d.]/.test(l));
  const data = new Float64Array(rows.flatMap((l) => l.trim().split(/\s+/).map(Number)));
  if (!(size >= 2) || data.length !== size ** 3 * 3) throw new Error("not a 3D .cube");
  return { size, data };
}

/** `lut` at `c` (0-1 each), interpolated between its eight nearest points. */
export function sample({ size, data }: Lut, c: V3): V3 {
  const n = size - 1;
  // Plain numbers, no arrays: the bake reads a LUT once a point (#619).
  const ar = Math.min(n, Math.max(0, c[0] * n));
  const ag = Math.min(n, Math.max(0, c[1] * n));
  const ab = Math.min(n, Math.max(0, c[2] * n));
  const [lr, lg, lb] = [Math.floor(ar), Math.floor(ag), Math.floor(ab)].map((v) =>
    Math.min(n - 1, v),
  ) as V3;
  const [tr, tg, tb] = [ar - lr, ag - lg, ab - lb];
  const out: V3 = [0, 0, 0];
  for (let k = 0; k < 8; k++) {
    const [dr, dg, db] = [k & 1, (k >> 1) & 1, (k >> 2) & 1];
    const w = 1 * (dr ? tr : 1 - tr) * (dg ? tg : 1 - tg) * (db ? tb : 1 - tb);
    if (!w) continue;
    const p = (((lb + db) * size + (lg + dg)) * size + (lr + dr)) * 3;
    out[0] += w * (data[p] as number);
    out[1] += w * (data[p + 1] as number);
    out[2] += w * (data[p + 2] as number);
  }
  return out;
}
