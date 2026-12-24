import { expect, test } from "bun:test";
import { bestLag, envelope } from "../src/inspect/sync.ts";

test("sync finds where one recording's sound sits in another's (#200)", () => {
  // Bursts at uneven times, heard by two microphones: the second starts 37 hops later, quieter, with its own noise.
  let seed = 7;
  const noise = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647 - 0.5;
  };
  const hop = 80;
  const take = new Float32Array(hop * 3000);
  for (const at of [100, 340, 410, 900, 1320, 1500, 2100, 2230, 2700]) {
    for (let i = at * hop; i < (at + 40) * hop; i++) take[i] = Math.sin(i / 3) * 0.5;
  }
  const a = take.map((v) => v + noise() * 0.01);
  const b = take.subarray(37 * hop).map((v) => v * 0.3 + noise() * 0.02);
  const { lag, score } = bestLag(envelope(a, hop), envelope(b, hop), 500);
  expect(lag).toBe(37);
  expect(score).toBeGreaterThan(0.8);
});

test("a stretch with no sound in it doesn't outweigh the sound around it (#879)", () => {
  const rate = 1000;
  // A room: noise that gets louder and softer, never the same way twice.
  let x = 7;
  const room = Float32Array.from({ length: 30 * rate }, (_, i) => {
    x = (x * 48271) % 2147483647;
    return (x / 2147483647 - 0.5) * (0.05 + Number((i / rate) ** 2 % 3.7 < 1.3));
  });
  const from = 3 * rate;
  const other = room.slice(from);
  other.fill(0, 0, 10 * rate);
  const [a, b] = [envelope(room, 10), envelope(other, 10)];
  expect(b.slice(0, 1000).every((v) => v === 0)).toBe(true);
  const { lag, score } = bestLag(a, b, 1500);
  expect(lag).toBe(300);
  expect(score).toBeGreaterThan(0.6);
});
