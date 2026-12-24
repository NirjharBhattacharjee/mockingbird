import { afterAll, beforeEach, expect, test } from "bun:test";
import { graphemes, type Look, type Style } from "../look.ts";
import { fitted } from "./fit.ts";

/** Titles that would run off the frame (#1114), in a style whose letters are all half as wide as they're high. */

const g = globalThis as any;
const had = g.OffscreenCanvas;
g.OffscreenCanvas = class {
  getContext() {
    return { measureText: (s: string) => ({ width: graphemes(s).length }) };
  }
};
afterAll(() => {
  g.OffscreenCanvas = had;
});

const m = { width: 1920, height: 1080 };
let drawn: [string, any][] = [];
const make = () =>
  ({
    title: (text: string, o: any) => drawn.push([text, o]),
    titleBox(text: string, o: any = {}) {
      const { x = 0.05, y = 0.1, size = 80, align = "left" } = o;
      const w = graphemes(text).length * size * 0.5;
      const left = x * 1920 - (align === "center" ? w / 2 : align === "right" ? w : 0);
      return { left, right: left + w, top: y * 1080, bottom: y * 1080 + size };
    },
  }) as unknown as Look;
const plain = { id: "plain", make } as unknown as Style;
const title = (text: string, o?: any, t = 9) => fitted(plain, make(), t, m).title(text, o);
const right = ([text, o]: [string, any]) => (make() as any).titleBox(text, o).right;

const SOON = "How a small machine learns to see the whole world";
const LONG = "The quick guide to teaching a small machine how to see the whole world";
const LONGER = `${LONG}, and then how to tell all of its friends about what it saw there`;

beforeEach(() => {
  drawn = [];
  g.__fitted = undefined;
});

test("a title that fits is drawn as it was asked for", () => {
  const o = { at: 1, tone: "good" };
  title("How AI learns", o);
  expect(drawn).toEqual([["How AI learns", o]]);
  expect(drawn[0]?.[1]).toBe(o);
});

test("one a little too long shrinks to the largest size that leaves the same room on both sides", () => {
  title(SOON);
  expect(drawn.length).toBe(1);
  expect(drawn[0]?.[1].size).toBe(70);
  expect(right(drawn[0] as any)).toBeLessThanOrEqual(0.95 * 1920);
});

test("a longer one keeps its size and wraps, whole words in even lines, one after the other", () => {
  title(LONG, { at: 1, tone: "good" });
  expect(drawn.map(([s]) => s)).toEqual([
    "The quick guide to teaching a small",
    "machine how to see the whole world",
  ]);
  for (const d of drawn) {
    expect(d[1]).toMatchObject({ size: undefined, tone: "good" });
    expect(right(d)).toBeLessThanOrEqual(0.95 * 1920);
  }
  const [a, b] = drawn.map(([, o]) => o);
  expect(a.line.slice(0, 2)).toEqual([0, drawn.map(([s]) => s)]);
  expect(b.line[0]).toBe(1);
  expect(a.y).toBeCloseTo(0.1);
  expect((b.y - a.y) * 1080).toBeGreaterThan(80);
  expect(a.at).toBe(1);
  expect(b.at).toBeGreaterThan(1);
});

test("it takes no more lines than it needs, and no more of the frame than there's room for", () => {
  title(LONGER);
  expect(drawn.length).toBe(3);
  drawn = [];
  title(`${LONGER}. ${LONGER}. ${LONGER}. ${LONGER}`);
  const [top, foot] = [drawn[0], drawn.at(-1)].map((d) => (make() as any).titleBox(...(d as any)));
  expect(foot.bottom - top.top).toBeLessThanOrEqual(0.4 * 1080);
  expect(drawn[0]?.[1].size).toBeGreaterThanOrEqual(36);
});

test("a title with a size of its own isn't touched, nor one that hasn't started", () => {
  title(LONGER, { size: 90 });
  title(LONGER, { at: 3 }, 2);
  expect(drawn).toEqual([
    [LONGER, { size: 90 }],
    [LONGER, { at: 3 }],
  ]);
});

test("the edge a title is aligned to is where it was put; a centred one is held on both sides", () => {
  title("How AI learns", { align: "right", x: 1.01 });
  expect(drawn[0]?.[1].size).toBeUndefined();
  drawn = [];
  title(LONG, { align: "center", x: 0.5 });
  const { left, right: end } = (make() as any).titleBox(...(drawn[0] as any));
  expect(left).toBeGreaterThanOrEqual(0.04 * 1920);
  expect(end).toBeLessThanOrEqual(0.96 * 1920);
});

test("a wrapped title near the foot is moved up until its last line shows", () => {
  title(LONGER, { y: 0.95 });
  const last = drawn.at(-1) as [string, any];
  expect((make() as any).titleBox(...last).bottom).toBeLessThanOrEqual(1080);
});

test("a word longer than a line, and a script without spaces, break between letters", () => {
  for (const text of [
    "ভাষা".repeat(80),
    "दुनिया".repeat(60),
    "小さな機械に世界の見方を教える".repeat(12),
  ]) {
    drawn = [];
    title(text);
    expect(drawn.length).toBeGreaterThan(1);
    expect(drawn.map(([s]) => s).join("")).toBe(text);
    expect(drawn.flatMap(([s]) => graphemes(s))).toEqual(graphemes(text));
    for (const d of drawn) expect(right(d)).toBeLessThanOrEqual(0.95 * 1920);
  }
});

test("a title is measured once, but again after a font it needs has loaded", () => {
  const document = g.document;
  let boxes = 0;
  const counted = {
    ...plain,
    make: () => ({
      ...make(),
      titleBox(...a: any[]) {
        boxes++;
        return (make() as any).titleBox(...a);
      },
    }),
  } as unknown as Style;
  const draw = () => {
    boxes = 0;
    fitted(counted, make(), 9, m).title(LONG);
    return boxes;
  };
  try {
    g.document = { fonts: [{ status: "loading" }] };
    expect(draw()).toBeGreaterThan(0);
    expect(draw()).toBeGreaterThan(0);
    g.document = { fonts: [{ status: "loaded" }] };
    expect(draw()).toBeGreaterThan(0);
    expect(draw()).toBe(0);
  } finally {
    g.document = document;
  }
});

test("one that fits where the style puts it is left alone as it slides or drops in", () => {
  for (const at of [{ x: 1.1 }, { x: 0.9 }, { x: 0.5 }, { x: 0.05 }, { y: -0.05 }, { y: 0.02 }]) {
    drawn = [];
    title("How AI learns", at);
    expect(drawn).toEqual([["How AI learns", at]]);
  }
});

test("where it's put never breaks a word: with no room there, it's laid out as at home", () => {
  title(LONG);
  const home = drawn.map(([s, o]) => [s, o.size]);
  drawn = [];
  title(LONG, { x: 0.9 });
  expect(drawn.map(([s, o]) => [s, o.size])).toEqual(home);
  for (const [, o] of drawn) expect(o.x).toBe(0.9);
});

test("a line of Japanese never starts with a closing mark, or ends on an opening one", () => {
  const text = "小さな機械は、世界を「どう」見ているのか。やさしく、短く、説明します。".repeat(3);
  for (const x of [0.05, 0.2, 0.3, 0.4, 0.5, 0.6]) {
    drawn = [];
    title(text, { x });
    expect(drawn.length).toBeGreaterThan(1);
    for (const [line] of drawn) {
      expect(line).not.toMatch(/^[」、。]/);
      expect(line).not.toMatch(/「$/);
    }
  }
});
