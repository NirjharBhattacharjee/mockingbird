import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listLuts, lutPath, matchName, saveLut } from "../src/colour/library.ts";
import { cropBars } from "../src/inspect/samples.ts";

test("letterbox and pillarbox bars are cut off, a dark picture isn't", () => {
  const [w, h] = [8, 6];
  const rgb = new Float32Array(w * h * 3);
  for (let y = 1; y < h - 1; y++)
    for (let x = 2; x < w; x++) rgb.fill(0.5, (y * w + x) * 3, (y * w + x) * 3 + 3);
  const cut = cropBars(rgb, w, h);
  expect([cut.width, cut.height]).toEqual([6, 4]);
  expect(cut.rgb.every((v) => v === 0.5)).toBe(true);
  // And says where in the frame what's left is.
  expect(cut.cut).toEqual({ x: 2 / 8, y: 1 / 6, w: 6 / 8, h: 4 / 6 });
  // An all-dark frame keeps at least 40% of each side.
  const dark = cropBars(new Float32Array(w * h * 3), w, h);
  expect(dark.width).toBeGreaterThanOrEqual(w * 0.4);
});

test("the LUT library names, saves and lists LUTs, and refuses a path for a name", () => {
  const dir = mkdtempSync(join(tmpdir(), "luts-"));
  try {
    const text = "LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n";
    const name = matchName(text);
    expect(name).toMatch(/^match-[0-9a-f]{12}$/);
    expect(saveLut(name, text, dir)).toBe(join(dir, `${name}.cube`));
    expect(listLuts(dir)).toEqual([name]);
    expect(() => lutPath("../x", dir)).toThrow("isn't a LUT name");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
