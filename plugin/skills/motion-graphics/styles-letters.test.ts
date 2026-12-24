// Every style draws text as a reader sees it (#1064): an emoji with its skin
// tone or family, and a Bangla or Hindi letter with its vowel sign, never come
// apart. Runs every style on a canvas that records what's drawn, so a new style
// is covered by being in styles/.
import { expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { graphemes } from "./kit/math.ts";
import { STYLES } from "./styles/index.ts";

// Every Indic letter here carries a sign and every emoji is several code
// points, so any one of them coming apart draws something that isn't in the list.
const TEXT = "বাংলা 👨‍👩‍👧 হিন্দি 🇧🇩 मेरी 👍🏽 भाषा";
const WHOLE = new Set(graphemes(TEXT));
const TRICKY = /[\u0900-\u09FF\uD800-\uDFFF]|\u200D/;

const bad = new Set<string>();
/** What's drawn must be made of whole characters of TEXT. */
function check(s: unknown, how: string) {
  for (const g of graphemes(String(s)))
    if (TRICKY.test(g) && !WHOLE.has(g)) bad.add(`${how} ${JSON.stringify(g)}`);
}

/** A canvas, context, gradient or anything else: every property and call gives another one. */
function fake(): any {
  const own: Record<string | symbol, unknown> = {
    fillText: (s: unknown) => check(s, "draws"),
    strokeText: (s: unknown) => check(s, "draws"),
    measureText: (s: string) => {
      check(s, "measures");
      return { width: s.length * 10 };
    },
    getImageData: (_x: number, _y: number, w: number, h: number) => ({
      width: w,
      height: h,
      data: new Uint8ClampedArray(Math.max(0, w * h) * 4),
    }),
    createImageData: (w: number, h: number) => own.getImageData?.call(null, 0, 0, w, h),
    [Symbol.toPrimitive]: () => 0,
  };
  return new Proxy(class {} as any, {
    get: (_, key) => {
      if (!(key in own)) own[key] = key === "then" ? undefined : fake();
      return own[key];
    },
    set: (_, key, value) => {
      own[key] = value;
      return true;
    },
    apply: () => fake(),
    construct: () => fake(),
  });
}

/** Taking the text apart by code points or code units, which a glyph table draws without fillText. */
function watch() {
  const p = String.prototype as any;
  const real = { iterator: p[Symbol.iterator], split: p.split, charAt: p.charAt };
  p[Symbol.iterator] = function () {
    if (TRICKY.test(this)) bad.add("spreads or loops over the text");
    return real.iterator.call(this);
  };
  p.split = function (by: unknown, limit?: number) {
    if (by === "" && TRICKY.test(this)) bad.add('splits the text with split("")');
    return real.split.call(this, by, limit);
  };
  p.charAt = function (i: number) {
    if (TRICKY.test(this)) bad.add("takes a charAt of the text");
    return real.charAt.call(this, i);
  };
  return () => {
    p[Symbol.iterator] = real.iterator;
    Object.assign(p, { split: real.split, charAt: real.charAt });
  };
}

function draw(id: string) {
  const m = { width: 1920, height: 1080, fps: 30, duration: 10 };
  // Through the entrances, then settled.
  for (let t = 0; t <= 4; t += t < 2 ? 0.04 : 0.5) {
    const look = (STYLES[id] as (typeof STYLES)[string]).make(fake(), t, m);
    look.surface();
    look.title(TEXT);
    look.title(TEXT, { x: 0.5, y: 0.3, align: "center", tone: "accent" });
    look.label(TEXT, 0.5, 0.5);
    look.label(TEXT, 0.9, 0.6, { align: "right", tone: "muted" });
    look.node(0.2, 0.7, 40);
    look.box(0.3, 0.7, 0.2, 0.1);
    look.link(0.1, 0.1, 0.9, 0.9, { bend: 0.2 });
    look.store(0.6, 0.7, 0.1, 0.1);
    look.stat(TEXT, 0.5, 0.8, { sub: TEXT });
    look.stat("12", 0.8, 0.8, { count: [0, 1234], sub: TEXT });
    look.mark("check", 0.7, 0.4);
    look.mark("cross", 0.8, 0.4);
    look.finish();
  }
}

test("every file in styles/ is a style in the index", () => {
  const files = readdirSync(`${import.meta.dir}/styles`)
    .filter((f) => f.endsWith(".ts") && !["index.ts", "look.ts"].includes(f))
    .map((f) => f.slice(0, -3));
  expect(Object.keys(STYLES).sort()).toEqual(files.sort());
});

test.each(Object.keys(STYLES))("%s never takes a letter or an emoji apart", (id) => {
  const g = globalThis as any;
  const had = [g.OffscreenCanvas, g.Path2D, g.document];
  g.OffscreenCanvas = g.Path2D = fake();
  g.document = fake();
  bad.clear();
  const unwatch = watch();
  try {
    draw(id);
  } finally {
    unwatch();
    [g.OffscreenCanvas, g.Path2D, g.document] = had;
  }
  expect([...bad].slice(0, 8)).toEqual([]);
});
