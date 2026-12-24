import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderHtml } from "@mockingbird/motion";
import { findChrome } from "../src/install/chrome.ts";
import { fontFaces } from "../src/install/fonts.ts";
import { KIT_URL, STYLES_URL } from "../src/motion/kit.ts";

/**
 * A line with Arabic and a Latin name in it reads in the right order in every style, as a real
 * Chrome draws it (#1158). Each style has to hand the canvas the whole line at once, and that
 * string, drawn again in one plain font, shows where the browser puts its words: in what
 * changes when only a word's dots or its accent do.
 */
const dir = mkdtempSync(join(tmpdir(), "mb-order-"));

/** How to mark each word, without making it wider. Some styles set capitals. */
const MARK = {
  قالت: ["قالت", "قالب"],
  حرب: ["حرب", "حرت"],
  Luna: ["(lu)(na)", "$1\u0301$2"],
  Nova: ["(nova)", "$1\u0301"],
};
/** Each line, and its words from the left as they should be seen. */
const LINES: [string, (keyof typeof MARK)[]][] = [
  // Arabic first, so the whole line runs from the right.
  ["قالت Luna Nova حرب", ["حرب", "Luna", "Nova", "قالت"]],
  // A name first: the line runs from the left, and the Arabic in it still from the right.
  ["Luna قالت حرب Nova", ["Luna", "حرب", "قالت", "Nova"]],
];
/** Numbers side by side, which have to stay where a browser puts them. */
const NUMBERS = [
  ...["قالت ١٢ ٣٤ Luna", "قالت 12 34 Luna", "من 2025 2026 حتى", "קנו 2 3 כרטיסים"],
  ...["Luna قالت 12 34 Nova", "15 12 2026 قالت", "اتصل 0800 123 456", "قالت 5% 10 $3"],
];

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("mixed lines in every style", () => {
  test.each(["title", "label"])(
    "a %s reads in order, however it's aligned",
    async (kind) => {
      const html = join(dir, `${kind}.html`);
      writeFileSync(
        html,
        `<!doctype html><meta charset="utf-8"><body><script type="module">
          import { page } from ${JSON.stringify(KIT_URL)};
          import { style, STYLES } from ${JSON.stringify(STYLES_URL)};
          const [W, H] = [960, 540];
          const MARK = ${JSON.stringify(MARK)};
          for (const f of document.fonts) void f.load();
          const canvas = () => new OffscreenCanvas(W, H).getContext("2d", { willReadFrequently: true });
          const pixels = (c) => new Uint32Array(c.getImageData(0, 0, W, H).data.buffer);
          /** The middle, across, of what's different in two pictures. */
          const middle = (a, b) => {
            let [sum, n] = [0, 0];
            a.forEach((p, i) => { if (p !== b[i]) { sum += i % W; n++; } });
            return sum / n;
          };
          let said = [];
          const { fillText } = OffscreenCanvasRenderingContext2D.prototype;
          OffscreenCanvasRenderingContext2D.prototype.fillText = function (s, ...at) {
            said.push([s, this.direction]);
            return fillText.call(this, s, ...at);
          };
          const plain = (s, direction) => {
            const c = canvas();
            c.font = '60px "Noto Sans Arabic", "Inter"';
            Object.assign(c, { direction, textAlign: "left", textBaseline: "middle" });
            fillText.call(c, s, 40, H / 2);
            return pixels(c);
          };
          const drawn = (id, m, text, align) => {
            const c = canvas();
            const l = style(id, c, 9, m);
            l.surface();
            if (${JSON.stringify(kind)} === "title") l.title(text, { x: 0.5, y: 0.4, size: 60, align });
            else l.label(text, 0.5, 0.5, { size: 60, align });
            l.finish();
            return pixels(c);
          };
          page((_, t, m) => {
            const bad = [];
            for (const id of Object.keys(STYLES)) {
              const bare = drawn(id, m, " ", "left");
              for (const [text, seen] of ${JSON.stringify(LINES)}) {
                said = [];
                const x = ["right", "center", "left"].map((align) => middle(drawn(id, m, text, align), bare));
                // What ends at a point is left of what starts there. A window's title stays where it is.
                if (!(x[0] <= x[1] + 1 && x[1] <= x[2] + 1)) bad.push(id + " is placed at " + x);
                const parts = said.filter(([s]) => /[\\u0600-\\u06FF]/.test(s));
                if (!parts.length) bad.push(id + " doesn't draw it");
                for (const key of new Set(parts.map((p) => p.join("|")))) {
                  const [s, way] = key.split("|");
                  const was = plain(s, way);
                  const at = seen.map((w) =>
                    middle(plain(s.replace(new RegExp(MARK[w][0], "i"), MARK[w][1]), way), was));
                  if (!at.every((x, i) => (i ? x > at[i - 1] : x > 0))) bad.push(id + " draws " + s + " at " + at);
                }
              }
            }
            // A style that hands the canvas its title whole, in capitals.
            for (const text of ${JSON.stringify(NUMBERS)}) {
              said = [];
              drawn("blueprint", m, text, "left");
              const [s, way] = said.find(([s]) => /[\\u0590-\\u06FF]/.test(s));
              const own = plain(text.toUpperCase(), /^[\\d ]*[a-z]/i.test(text) ? "ltr" : "rtl");
              if (plain(s.toUpperCase(), way).some((p, i) => p !== own[i])) bad.push("the numbers move in " + text);
            }
            if (bad.length) throw new Error("wrong: " + bad.join("; "));
          });
        </script></body>`,
      );
      const chrome = findChrome();
      if (!chrome) throw new Error("no Chrome: run `mockingbird models pull chrome`");
      const size = { width: 960, height: 540, fps: 10, duration: 0.1 };
      const out = join(dir, `${kind}.mp4`);
      expect(await renderHtml(html, { chrome, out, ...size, fonts: fontFaces() })).toBeDefined();
    },
    120_000,
  );
});
