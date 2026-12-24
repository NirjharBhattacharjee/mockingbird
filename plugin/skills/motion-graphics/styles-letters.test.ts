// Every style draws text as a reader sees it (#1064): an emoji with its skin
// tone or family, and a Bangla or Hindi letter with its vowel sign, never come
// apart. Runs every style on a canvas that records what's drawn, so a new style
// is covered by being in styles/.
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { graphemes } from "./kit/math.ts";
import { STYLES } from "./styles/index.ts";
import { pieces, stackFor, unbroken } from "./styles/letters/font.ts";
import { textCells } from "./styles/letters/sampler.ts";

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
      return { width: graphemes(s).length * 10 };
    },
    getImageData: (_x: number, _y: number, w: number, h: number) => {
      const data = new Uint8ClampedArray(Math.max(0, w * h) * 4);
      // One short stroke, so a letter read back from a font has something to it.
      data.fill(255, 0, 40);
      return { width: w, height: h, data };
    },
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
      if (["string", "number"].includes(typeof value)) calls.push([`${String(key)}=`, [value]]);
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
const look = (id: string, t: number, m = M) =>
  (STYLES[id] as (typeof STYLES)[string]).make(fake(), t, m);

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
    /(\b(s|str|text|value|caps|title|label|sub)|to(Upper|Lower)Case\(\))\[(i|j|k|n)\]/.test(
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
  expect(drawn("CAF\u00C9 cr\u00E8me")).toBe(drawn("CAFE creme"));
  // A letter outside the table is drawn too, in any script.
  for (const letter of ["ক্ষ", "क्या", "Ж", "€", "&"]) expect(drawn(letter)).not.toBe(drawn(" "));
});

test("letters a glyph table lacks go to the font a phrase at a time", () => {
  expect(pieces("Tea é চা ক্ষেত!", { T: "t", E: "e", A: "a", "!": "x" })).toEqual([
    { text: "T", glyph: "t" },
    { text: "E", glyph: "e" },
    { text: "A", glyph: "a" },
    { text: " " },
    { text: "É", glyph: "e" },
    { text: " " },
    { text: "চা ক্ষেত" },
    { text: "!", glyph: "x" },
  ]);
  // Laid left to right in pieces, a right-to-left text would come out back to front.
  for (const text of ["שלום, עולם!", "مرحبا 2026 بالعالم"])
    expect(pieces(text, { ",": "c", "!": "x", "2": "2", "0": "0", "6": "6" })).toEqual([
      { text, glyph: undefined },
    ]);
});

test("a text asks for its own scripts' fonts, and no others", () => {
  expect(stackFor("मशीन")).toBe('"Noto Sans Devanagari", sans-serif');
  expect(stackFor("日本語の")).toBe('"Noto Sans JP", "Noto Sans SC", sans-serif');
  expect(stackFor("עולם 🎉")).toBe('"Noto Sans Hebrew", "Noto Color Emoji", sans-serif');
  expect(stackFor("€")).toBe('"Noto Sans Bengali", sans-serif');
});

test("a line that never lifts covers every cell in single steps", () => {
  // A bar with a leg, a dot over it, and a letter apart.
  const letter = [0, 1, 2, 3].map((x) => [x, -4] as [number, number]);
  const cells: [number, number][] = [...letter, [1, -3], [1, -2], [1, -1], [2, -8], [9, -1]];
  const lines = unbroken(cells);
  expect(lines.length).toBe(2);
  expect(lines[0]?.[0]).toEqual([1, -1]);
  const walked = new Set(lines.flat().map(String));
  for (const c of cells) expect(walked.has(String(c))).toBe(true);
  for (const line of lines)
    for (const [i, [x, y]] of line.slice(1).entries()) {
      const [a, b] = line[i] as [number, number];
      expect(Math.max(Math.abs(x - a), Math.abs(y - b))).toBe(1);
    }
});

test("cross-stitch works a word from a font as fast as a Latin one", () => {
  onFake(() => {
    const latin = textCells("ABCDEFGHIJKLMNOPQRSTUVWXYZ", 2, 9).work;
    expect(textCells("ক্ষ".repeat(26), 2, 9).work).toBeCloseTo(latin);
    // The spaces between words are no work in either.
    expect(textCells(`${"ক্ষ".repeat(13)} ${"ক্ষ ".repeat(13)}`, 2, 9).work).toBeCloseTo(latin);
  });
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

/** Pixels by their count: writing out a whole frame of them takes seconds. */
const brief = (_: string, v: unknown) => (ArrayBuffer.isView(v) ? v.byteLength : v);

// Every drawing call of a title, a label and a stat in letters of several code
// units must come at the same moment as with letters of one. "中" is one, has no
// capital, and is in no style's glyph table.
test.each(Object.keys(STYLES))(
  "%s brings a text in at the same pace whatever its letters",
  (id) => {
    const frames = (letter: string) => {
      const s = `${letter.repeat(3)} `.repeat(4);
      const out: string[] = [];
      onFake(() => {
        for (let t = 0; t <= 2; t += 0.1) {
          calls = [];
          const l = look(id, t, { ...M, width: 480, height: 270 });
          l.title(s);
          l.label(s, 0.5, 0.5);
          l.stat("7", 0.5, 0.8, { sub: s });
          l.finish();
          // The fonts asked for go by the script, so they're left out.
          const said = JSON.stringify(calls, brief).replace(/\\"Noto [^"]*", /g, "");
          out.push(String(Bun.hash(said.replaceAll(letter, "中"))));
        }
      });
      return out;
    };
    const one = frames("中");
    for (const letter of ["👨‍👩‍👧", "ষ্টা"]) {
      const other = frames(letter);
      expect(other.findIndex((f, i) => f !== one[i])).toBe(-1);
    }
  },
);
