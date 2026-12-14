import { expect, test } from "bun:test";
import { kmeans, mad, median, quantiles, random, sphere } from "../src/stats.ts";

test("the PRNG is seeded", () => {
  const [a, b] = [random(7), random(7)];
  const xs = Array.from({ length: 5 }, () => a());
  expect(Array.from({ length: 5 }, () => b())).toEqual(xs);
  expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
  expect(random(8)()).not.toBe(xs[0]);
});

test("quantiles, weighted or not, and a robust spread", () => {
  const v = [5, 1, 4, 2, 3];
  expect(quantiles(v, [0, 0.5, 1])).toEqual([1, 3, 5]);
  expect(quantiles(v, [0.25])[0]).toBe(2);
  // Weight on 5 drags the median there.
  expect(median(v, [10, 1, 1, 1, 1])).toBe(5);
  expect(median([1, 2, 3, 4, 100])).toBe(3);
  expect(mad([1, 2, 3, 4, 100])).toBeCloseTo(1.4826, 6);
  expect(quantiles([], [0.5])[0]).toBeNaN();
});

test("k-means finds two clusters the same way every run", () => {
  const rand = random(3);
  const pts: number[] = [];
  for (let i = 0; i < 200; i++) {
    const c = i < 150 ? 0.2 : 0.8;
    pts.push(c + (rand() - 0.5) * 0.05, c + (rand() - 0.5) * 0.05, c);
  }
  const a = kmeans(pts, 3, 2, { seed: 5 });
  expect(kmeans(pts, 3, 2, { seed: 5 })).toEqual(a);
  const big = (a.shares[0] as number) > (a.shares[1] as number) ? 0 : 1;
  expect(a.shares[big]).toBeCloseTo(0.75, 6);
  expect(a.centres[big * 3]).toBeCloseTo(0.2, 1);
  expect(kmeans([0.5, 0.5, 0.5], 3, 4).shares).toEqual([1]);
});

test("the sphere's directions are unit vectors spread both ways", () => {
  const d = sphere(64);
  let z = 0;
  for (let i = 0; i < 64; i++) {
    expect(
      Math.hypot(d[i * 3] as number, d[i * 3 + 1] as number, d[i * 3 + 2] as number),
    ).toBeCloseTo(1, 12);
    z += d[i * 3 + 2] as number;
  }
  expect(Math.abs(z)).toBeLessThan(1e-9);
});
