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
  test.each(SIZES)(
    "a long title stays inside a %s frame",
    async (name, size) => {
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
        style(id, c, 60, m).title(${JSON.stringify(LONG)});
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
      await wrong(name, size, check);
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
});
