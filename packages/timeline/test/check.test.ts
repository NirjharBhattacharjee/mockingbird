import { describe, expect, test } from "bun:test";
import { check } from "../src/check.ts";

describe("check", () => {
  test("names a misspelt field instead of ignoring it", () => {
    expect(() =>
      check({ version: 1, clips: [{ id: "c1", path: "a.mp4", from: 0, to: 1, zoomz: 2 }] }),
    ).toThrow("clips[0] has no zoomz");
  });

  test("refuses a clip that ends before it starts, a duplicate id, and an attachment to no clip", () => {
    expect(() => check({ version: 1, clips: [{ id: "c1", path: "a", from: 2, to: 1 }] })).toThrow(
      "from < to",
    );
    expect(() =>
      check({
        version: 1,
        clips: [{ id: "x", path: "a", from: 0, to: 1 }],
        texts: [{ id: "x", text: "hi", from: 0, to: 1 }],
      }),
    ).toThrow("Two items have the id x");
    expect(() =>
      check({ version: 1, texts: [{ id: "t1", text: "hi", clip: "c9", from: 0, to: 1 }] }),
    ).toThrow("t1 is on clip c9");
  });

  test("a clip shorter than a frame at the project's rate is refused, and one a frame long isn't (#837)", () => {
    const at = (fps: number, clip: object) =>
      check({ version: 1, fps, clips: [{ id: "c1", path: "a", ...clip }] });
    // 0.1 s at speed 4 is 0.025 s.
    expect(() => at(30, { from: 0, to: 0.1, speed: 4 })).toThrow(
      "clips[0] (c1) lasts 0.025 s, after its speed, less than one frame at 30 a second",
    );
    expect(at(30, { from: 0, to: 0.033 }).clips).toHaveLength(1);
    expect(at(30, { from: 0, to: 0.1, speed: 3 }).clips).toHaveLength(1);
    // With no rate set, render checks at the source's; a project read from disk still opens.
    expect(
      check({ version: 1, clips: [{ id: "c1", path: "a", from: 0, to: 0.01 }] }).clips,
    ).toHaveLength(1);
    expect(
      check({ version: 1, fps: 30, clips: [{ id: "c1", path: "a", from: 0, to: 0.01 }] }, []).clips,
    ).toHaveLength(1);
  });

  test("a split's size can only be the 1080x1920 it comes out at", () => {
    const split = { top: { x: 0, y: 0, w: 1, h: 0.5 }, bottom: { x: 0, y: 0.5, w: 1, h: 0.5 } };
    expect(() => check({ version: 1, split, size: "1920x1080" })).toThrow(
      "always comes out 1080x1920",
    );
    expect(check({ version: 1, split, size: "1080x1920" }).size).toBe("1080x1920");
  });

  test("takes only an even WIDTHxHEIGHT", () => {
    expect(() => check({ version: 1, size: "1081x1920" })).toThrow("size must be");
    expect(check({ version: 1, size: "1920x1080" }).size).toBe("1920x1080");
  });
});

test('a clip\'s `fit` is "contain" and its `background` a #rrggbb that needs it (#977)', () => {
  const of = (clip: object) => () =>
    check({ version: 1, clips: [{ id: "c1", path: "a.mp4", from: 0, to: 1, ...clip }] });
  expect(of({ fit: "contain", background: "#10AbfF" })().clips[0]?.fit).toBe("contain");
  expect(of({ fit: "cover" })).toThrow('clips[0].fit must be "contain"');
  expect(of({ fit: "contain", background: "#fff" })).toThrow("clips[0].background must be");
  expect(of({ background: "#101010" })).toThrow('clips[0].background needs fit: "contain"');
});
