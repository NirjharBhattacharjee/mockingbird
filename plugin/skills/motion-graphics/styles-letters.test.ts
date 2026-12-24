// Every style draws text as a reader sees it (#1064): an emoji with its skin
// tone or family, and a Bangla or Hindi letter with its vowel sign, never come
// apart. Runs every style on a canvas that records what's drawn, so a new style
// is covered by being in styles/.
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { graphemes } from "./kit/math.ts";
import { STYLES } from "./styles/index.ts";

// Every Indic letter here carries a sign and every emoji is several code
// points, so any one of them coming apart draws something that isn't in the list.
const TEXT = "বাংলা 👨‍👩‍👧 হিন্দি 🇧🇩 मेरी 👍🏽 भाषा";
const WHOLE = new Set(graphemes(TEXT));
const TRICKY = /[\u0900-\u09FF\uD800-\uDFFF]|\u200D/;

const bad = new Set<string>();
/** Every drawing call, for the tests that compare what two strings draw. */
let calls: [string, unknown[]][] = [];
/** What's drawn must be made of whole characters of TEXT. */
function check(s: unknown, how: string) {
  for (const g of graphemes(String(s)))
    if (TRICKY.test(g) && !WHOLE.has(g)) bad.add(`${how} ${JSON.stringify(g)}`);
}

/** A canvas, context, gradient or anything else: every property and call gives another one. */
function fake(name = ""): any {
  const own: Record<string | symbol, unknown> = {
    fillText: (s: unknown, ...at: unknown[]) => {
      check(s, "draws");
      calls.push(["fillText", [s, ...at]]);
    },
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
      if (!(key in own)) own[key] = key === "then" ? undefined : fake(String(key));
      return own[key];
    },
    set: (_, key, value) => {
      own[key] = value;
      return true;
    },
    apply: (_, __, args) => {
      calls.push([name, args]);
      return fake();
    },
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

/** `run` with a browser's canvases stood in for, and nothing kept from another run. */
function onFake(run: () => void) {
  const g = globalThis as any;
  const had = [g.OffscreenCanvas, g.Path2D, g.document];
  const kept = new Set(Object.keys(g));
  g.OffscreenCanvas = g.Path2D = fake();
  g.document = fake();
  try {
    run();
  } finally {
    [g.OffscreenCanvas, g.Path2D, g.document] = had;
    // A style's caches would hide the next run's drawing.
    for (const key of Object.keys(g)) if (!kept.has(key)) delete g[key];
  }
}

const M = { width: 1920, height: 1080, fps: 30, duration: 10 };
const look = (id: string, t: number) => (STYLES[id] as (typeof STYLES)[string]).make(fake(), t, M);

test.each(Object.keys(STYLES))("%s never takes a letter or an emoji apart", (id) => {
  bad.clear();
  onFake(() => {
    const unwatch = watch();
    try {
      draw(id);
    } finally {
      unwatch();
    }
  });
  expect([...bad].slice(0, 8)).toEqual([]);
});

// A glyph table read letter by letter draws nothing for a script it lacks, so
// an index into the text can't be seen on the canvas. It's read in the source.
test("no style walks its text by index", () => {
  const found = Object.keys(STYLES).filter((id) =>
    /\b(s|str|text|value|caps|title|label|sub)\[(i|j|k|n)\]/.test(
      readFileSync(`${import.meta.dir}/styles/${id}.ts`, "utf8"),
    ),
  );
  expect(found).toEqual([]);
});

// The accent is written apart from its E, as some keyboards and files have it.
test.each(["cross-stitch", "etch-sketch"])("%s keeps a letter that has an accent", (id) => {
  const drawn = (text: string) => {
    calls = [];
    onFake(() => {
      look(id, 5).title(text);
    });
    return JSON.stringify(calls);
  };
  expect(drawn("CAFE\u0301 cre\u0300me")).toBe(drawn("CAFE creme"));
});

test.each(["ascii-render", "teletext", "vector-arcade", "light-painting"])(
  "%s holds every character to its cell",
  (id) => {
    calls = [];
    onFake(() => {
      const l = look(id, 5);
      l.title("👍🏽🇧🇩 किलो");
      l.label("👍🏽🇧🇩 किलो", 0.5, 0.5);
      l.stat("👍🏽🇧🇩 किलो", 0.5, 0.8);
      l.finish();
    });
    const loose = calls.filter(
      ([name, [s, , , wide]]) =>
        name === "fillText" && TRICKY.test(String(s)) && graphemes(String(s)).length === 1 && !wide,
    );
    expect(loose.map(([, [s]]) => s)).toEqual([]);
  },
);

// "€" is one code unit and no style has a glyph for it; an emoji is several.
test.each(["art-deco", "claymation", "neon-sign", "voxel", "vector-arcade", "wireframe-terrain"])(
  "%s brings a title in at the same pace whatever its letters",
  (id) => {
    const frames = (letter: string) => {
      const out: number[][] = [];
      onFake(() => {
        for (let t = 0; t <= 2; t += 0.02) {
          calls = [];
          look(id, t).title(letter.repeat(10));
          out.push(
            calls
              .filter(([name]) => name === "fillText")
              .map(([, [s]]) => graphemes(String(s)).length),
          );
        }
      });
      return out;
    };
    expect(frames("👨‍👩‍👧")).toEqual(frames("€"));
  },
);
