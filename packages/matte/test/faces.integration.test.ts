import { beforeAll, describe, expect, test } from "bun:test";
import { FaceFinder } from "../src/faces.ts";
import { drawnFace as face, H, W } from "./drawn-face.ts";

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("FaceFinder (integration)", () => {
  let faces: FaceFinder;
  beforeAll(async () => {
    faces = await FaceFinder.load();
  });

  test("a face is found where it is, in shares of the frame, once", async () => {
    for (const [x, y, r] of [
      [200, 80, 36],
      [90, 70, 50],
    ] as const) {
      const found = await faces.find(face(x, y, r), W, H);
      expect(found).toHaveLength(1);
      const f = found[0] as (typeof found)[number];
      expect(Math.abs((f.x + f.w / 2) * W - x)).toBeLessThan(0.2 * r);
      expect(Math.abs((f.y + f.h / 2) * H - y)).toBeLessThan(0.35 * r);
      expect((f.w * W) / r).toBeWithin(1.2, 2.2);
    }
  });

  test("a plain wall has none, and a frame too big says so", async () => {
    expect(await faces.find(new Float32Array(W * H * 3).fill(0.4), W, H)).toEqual([]);
    await expect(faces.find([], 641, 100)).rejects.toThrow("over 640 a side");
  });
});
