import { expect, test } from "bun:test";
import { beats, kept, mean, read, report, type Vote, votesOf } from "./score.ts";

const vote = (video: string, rank: string): Vote => ({
  video,
  rank: [...rank],
  verdict: Object.fromEntries([...rank].map((n, i) => [n, Math.max(0, 2 - i)])),
});

test("a sheet's letters are read back through the key, and half an answer is left out", () => {
  const key = {
    "001": ["7-0", "x", "y", "z"],
    "002": ["8-1", "z", "x", "y"],
    "003": ["9", "x", "y", "z"],
  };
  const bad: string[] = [];
  const votes = votesOf(
    key,
    {
      "001": { rank: "CAB", verdict: { A: 1, B: 0, C: 2 } },
      "002": { rank: "CAB", verdict: { A: 1, B: 0, C: 2 } },
      "003": { rank: "CAC", verdict: { A: 1, B: 0, C: 2 } },
      "004": { rank: "ABC", verdict: {} },
    },
    (s) => bad.push(s),
  );
  expect(votes).toEqual([
    { video: "7", rank: ["z", "x", "y"], verdict: { z: 2, x: 1, y: 0 } },
    { video: "8", rank: ["y", "z", "x"], verdict: { y: 2, z: 1, x: 0 } },
  ]);
  expect(bad).toEqual(["003", "004"]);
  expect(read(kept("t", votes)).get("t")).toEqual(votes);
});

test("a video counts once, however many of its stills were judged", () => {
  const ten = Array.from({ length: 10 }, (_, i) => vote(String(i), i % 2 ? "ab" : "ba"));
  const [m, from, to] = beats(ten, "a", "b");
  expect(m).toBe(0.5);
  // The same ten answers twice over are no surer.
  const [m2, from2, to2] = beats([...ten, ...ten], "a", "b");
  expect([m2, from2, to2]).toEqual([m, from, to]);
  // Twenty videos are.
  const more = Array.from({ length: 20 }, (_, i) => vote(String(i), i % 2 ? "ab" : "ba"));
  const [, from3, to3] = beats(more, "a", "b");
  expect(to3 - from3).toBeLessThan(to - from);
  expect(mean(ten, (v) => v.rank.indexOf("a") + 1)[0]).toBe(1.5);
});

test("the report has the best version first", () => {
  const text = report([vote("1", "abc"), vote("2", "acb"), vote("3", "bac")], "a");
  expect(text).toContain("3 videos, 3 stills");
  expect(text.indexOf("| a | 1.33")).toBeLessThan(text.indexOf("| b | 2.00"));
  expect(text).toMatch(/\| c \| 100% \(100 to 100\) \|/);
  expect(text).toMatch(/\| a \| 1\.33 .* \| 67% \| 0% \| 67% /);
});
