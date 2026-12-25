import { describe, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderHtml } from "@mockingbird/motion";
import { findChrome } from "../src/install/chrome.ts";
import { fontFaces } from "../src/install/fonts.ts";
import { KIT_URL, STYLES_URL } from "../src/motion/kit.ts";

/**
 * A title in every style, as a real Chrome draws it (#1114): a long one stays inside the frame,
 * and one that fits is the style's own, pixel for pixel. How wide a style's letters come out
 * only shows with its fonts.
 */
const dir = mkdtempSync(join(tmpdir(), "mb-titles-"));

/** Runs `check`, a function body that returns what's wrong with the style `id`, for every style. */
async function wrong(name: string, [width, height]: [number, number], check: string) {
  const html = join(dir, `${name}.html`);
  writeFileSync(
    html,
    `<!doctype html><meta charset="utf-8"><body><script type="module">
      import { page } from ${JSON.stringify(KIT_URL)};
      import { style, STYLES } from ${JSON.stringify(STYLES_URL)};
      const [W, H] = [${width}, ${height}];
      const canvas = (w, h) => new OffscreenCanvas(w, h).getContext("2d", { willReadFrequently: true });
      const pixels = (c) => new Uint32Array(c.getImageData(0, 0, c.canvas.width, c.canvas.height).data.buffer);
      // The render waits for what's loading before its first frame.
      for (const f of document.fonts) void f.load();
      page((_, t, m) => {
        const bad = Object.keys(STYLES).flatMap((id) => { ${check} });
        if (bad.length) throw new Error("wrong: " + bad.join("; "));
      });
    </script></body>`,
  );
  const chrome = findChrome();
  if (!chrome) throw new Error("no Chrome: run `mockingbird models pull chrome`");
  const out = join(dir, `${name}.mp4`);
  const size = { width, height, fps: 10, duration: 0.1 };
  return renderHtml(html, { chrome, out, ...size, fonts: fontFaces() });
}

const LONG = "The quick guide to teaching a small machine how to see the whole world";
const SIZES: [string, [number, number]][] = [
  ["wide", [960, 540]],
  ["tall", [540, 960]],
];

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("titles in every style", () => {
  // Japanese wraps without spaces, and a style's own letters don't have it.
  const JAPANESE =
    "小さな機械は、世界をどう見ているのか。その仕組みを、やさしく、短く、説明します。そして、みんなで学びます。";
  const LONG_ONES = SIZES.flatMap(([name, size]) => [
    [name, "Latin", LONG, size] as const,
    [name, "Japanese", JAPANESE, size] as const,
  ]);
  test.each(LONG_ONES)(
    "a long title stays inside a %s frame, in %s",
    async (name, script, title, size) => {
      // Drawn with a frame's width of room on both sides, so what runs off shows. A style that
      // draws on a canvas of its own says where each line of its title is instead.
      const check = `
        const c = canvas(3 * W, H);
        c.translate(W, 0);
        const { make } = STYLES[id];
        let boxes;
        STYLES[id].make = (ctx, t, m) => {
          const l = make(ctx, t, m);
          const { title, titleBox } = l;
          if (ctx !== c || !titleBox) return l;
          return { ...l, title: (s, o) => { (boxes ??= []).push(titleBox(s, o)); title(s, o); } };
        };
        style(id, c, 60, m).title(${JSON.stringify(title)});
        STYLES[id].make = make;
        if (!boxes) {
          let [left, right] = [Infinity, -Infinity];
          pixels(c).forEach((p, i) => {
            if (p >>> 24 < 128) return;
            left = Math.min(left, (i % (3 * W)) - W);
            right = Math.max(right, (i % (3 * W)) - W + 1);
          });
          boxes = [{ left, right }];
        }
        // On the left a bit of tape may stick out, as it does round a short title.
        return boxes
          .filter((b) => !(b.left >= -0.02 * W && b.right <= W))
          .map((b) => id + " " + Math.round(b.left) + " to " + Math.round(b.right));`;
      await wrong(`${name}-${script}`, size, check);
    },
    120_000,
  );

  test("a title that fits is the style's own, pixel for pixel, as it comes in and after", async () => {
    const check = `
      const texts = ["How AI learns", "মেশিন কীভাবে শেখে", "मशीन कैसे सीखती है", "كيف تتعلم الآلة"];
      return texts.flatMap((text) => [0.4, 9].flatMap((t) => {
        const [a, b] = [style, (id, ...at) => STYLES[id].make(...at)].map((look) => {
          const c = canvas(W, H);
          const l = look(id, c, t, m);
          l.surface();
          l.title(text);
          l.finish();
          return pixels(c);
        });
        return a.every((p, i) => p === b[i]) ? [] : [id + " " + text + " at " + t];
      }));`;
    await wrong("same", [960, 540], check);
  }, 120_000);

  /** Draws with the style `id` on a new canvas, fitted or the style's own, and returns its pixels. */
  const DRAWN = `
    const drawn = (make, draw, t = 9) => {
      const c = canvas(W, H);
      const l = make(c, t, m);
      l.surface();
      draw(l, c);
      l.finish();
      return pixels(c);
    };
    const same = (a, b) => a.every((p, i) => p === b[i]);`;

  test("a short title slides and drops in whole, as the style draws it", async () => {
    const check = `${DRAWN}
      const places = [{ x: 1.1 }, { x: 0.9 }, { x: 0.5 }, { x: 0.2 }, { x: 0.05 }, { y: -0.05 }, { y: 0.02 }];
      return places.flatMap((o) => {
        const [a, b] = [(...at) => style(id, ...at), STYLES[id].make].map((make) =>
          drawn(make, (l) => l.title("How AI learns", o)));
        return same(a, b) ? [] : [id + " at " + JSON.stringify(o)];
      });`;
    await wrong("slides", [960, 540], check);
  }, 120_000);

  test.each(SIZES)(
    "a long title aligned to the right stays inside a %s frame",
    async (name, size) => {
      // The seven underline styles, and two whose other lettering ran past it.
      const check = `
        const ids = ["whiteboard", "blueprint", "ballpoint-notebook", "chalkboard", "napkin-sketch",
          "risograph", "botanical-plate", "light-painting", "spirograph"];
        if (!ids.includes(id)) return [];
        const c = canvas(3 * W, H);
        c.translate(W, 0);
        style(id, c, 60, m).title(${JSON.stringify(LONG)}, { align: "right", x: 0.95 });
        let [left, right] = [Infinity, -Infinity];
        pixels(c).forEach((p, i) => {
          if (p >>> 24 < 128) return;
          left = Math.min(left, (i % (3 * W)) - W);
          right = Math.max(right, (i % (3 * W)) - W + 1);
        });
        return left >= -0.02 * W && right <= W ? [] : [id + " " + left + " to " + right];`;
      await wrong(`right-${name}`, size, check);
    },
    120_000,
  );

  test("a title near the foot stays on the toy's screen", async () => {
    const check = `
      const title = ${JSON.stringify(`${LONG.split(" ").slice(0, 14).join(" ")} and what it saw there`)};
      const foot = { "ms-paint": 0.82, "etch-sketch": 0.88 }[id];
      if (!foot) return [];
      let bottom = 0;
      const c = canvas(W, H);
      const { make } = STYLES[id];
      if (id === "ms-paint") {
        STYLES[id].make = (ctx, t, m) => {
          const l = make(ctx, t, m);
          const { titleBox } = l;
          if (ctx !== c) return l;
          return { ...l, title: (s, o) => { bottom = Math.max(bottom, titleBox(s, o).bottom); } };
        };
        style(id, c, 60, m).title(title, { y: 0.9 });
        STYLES[id].make = make;
      } else {
        style(id, c, 60, m).title(title, { y: 0.9 });
        pixels(c).forEach((p, i) => { if (p >>> 24 >= 128) bottom = Math.floor(i / W) + 1; });
      }
      return bottom && bottom <= foot * H ? [] : [id + " to " + bottom + " of " + H];`;
    await wrong("foot", [960, 540], check);
  }, 120_000);

  test("what a style adds once is drawn once, though two lines read the same", async () => {
    const check = `${DRAWN}
      if (!["bauhaus", "sumi-e", "ukiyo-e", "crt-terminal"].includes(id)) return [];
      const first = (last) => drawn(STYLES[id].make,
        (l) => l.title("Same words", { line: [0, ["Same words", last], 0.1] }));
      return same(first("Same words"), first("Other words")) ? [] : [id];`;
    await wrong("once", [960, 540], check);
  }, 120_000);

  test("linocut's margin keeps the whole of a wrapped title", async () => {
    const check = `
      if (id !== "linocut") return [];
      const c = canvas(W, H);
      const said = [];
      const fill = c.fillText.bind(c);
      c.fillText = (s, ...at) => { said.push(s); fill(s, ...at); };
      const l = style(id, c, 60, m);
      l.title(${JSON.stringify(LONG)});
      l.finish();
      return said.includes(${JSON.stringify(LONG)}) ? [] : said;`;
    await wrong("margin", [540, 960], check);
  }, 120_000);

  // The rule under, or over, a title follows its alignment (#1125). Each: the style, and the
  // rows of its rule, in title sizes from the title's middle.
  test("a title's rule starts where the title does, however it's aligned", async () => {
    const check = `${DRAWN}
      const rows = { chalkboard: [0.55, 1.1], "editorial-chart": [-1.1, -0.8] }[id];
      if (!rows) return [];
      const size = 90, u = Math.min(W, H) / 1080;
      const bare = drawn(STYLES[id].make, () => {});
      return ["left", "center", "right"].flatMap((align) => {
        const got = drawn(STYLES[id].make, (l) => l.title("How AI learns", { x: 0.5, y: 0.5, size, align }));
        const left = ([a, b]) => Math.min(...[...got.keys()]
          .filter((i) => got[i] !== bare[i])
          .filter((i) => { const d = (Math.floor(i / W) - H / 2) / (size * u); return d > a && d < b; })
          .map((i) => i % W));
        const [rule, words] = [left(rows), left([-0.4, 0.4])];
        return Math.abs(rule - words) < 0.02 * W ? [] : [id + " " + align + " " + rule + " for " + words];
      });`;
    await wrong("rules", [960, 540], check);
  }, 120_000);

  // Teletext put each letter in a cell of its own, so Arabic came apart and ran backwards (#1125).
  test("teletext sets a right-to-left title as one string", async () => {
    const check = `
      if (id !== "teletext") return [];
      return ["قمر جميل فوق النهر", "ירח מעל הנהר"].flatMap((text) => {
        const c = canvas(W, H);
        const said = [];
        const fill = c.fillText.bind(c);
        // Without the marks and the unbreaking spaces every style's lines get (#1158).
        const bare = (s) => s.replace(/[\\u2066-\\u2069]/g, "").replaceAll("\\u00A0", " ");
        c.fillText = (s, ...at) => { said.push(bare(s) + " " + c.direction); fill(s, ...at); };
        const l = style(id, c, 0.2, m);
        l.surface();
        l.title(text);
        l.finish();
        return said.includes(text + " rtl") ? [] : [said.join("|")];
      });`;
    await wrong("teletext", [960, 540], check);
  }, 120_000);
});
