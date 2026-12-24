import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderHtml } from "@mockingbird/motion";
import { findChrome } from "../src/install/chrome.ts";
import { fontFaces } from "../src/install/fonts.ts";
import { KIT_URL, STYLES_URL } from "../src/motion/kit.ts";

/**
 * cross-stitch and etch-sketch draw a letter their alphabets lack from a font's pixels (#1097).
 * Whether the font has loaded, and how long a big word takes, only show in a real Chrome.
 */
const dir = mkdtempSync(join(tmpdir(), "mb-letters-"));

/** The frames a page comes to, as a hash each, after `setup` and with `draw` for a frame. */
async function frames(
  name: string,
  setup: string,
  draw: string,
  size = [960, 540],
  duration = 0.4,
) {
  const html = join(dir, `${name}.html`);
  writeFileSync(
    html,
    `<!doctype html><meta charset="utf-8"><body style="margin:0"><script type="module">
      import { page } from ${JSON.stringify(KIT_URL)};
      import { style } from ${JSON.stringify(STYLES_URL)};
      ${setup}
      page((ctx, t, m) => { ${draw} });
    </script></body>`,
  );
  const out = join(dir, `${name}.mp4`);
  const [width = 960, height = 540] = size;
  const chrome = findChrome();
  if (!chrome) throw new Error("no Chrome: run `mockingbird models pull chrome`");
  await renderHtml(html, { chrome, out, width, height, fps: 10, duration, fonts: fontFaces() });
  const r = Bun.spawnSync(["ffmpeg", "-v", "error", "-i", out, "-f", "framemd5", "-"]);
  return r.stdout
    .toString()
    .split("\n")
    .filter((l) => l && !l.startsWith("#"))
    .map((l) => l.split(",").at(-1)?.trim());
}

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("letters from a font", () => {
  // Hindi, and texts that need two fonts, are the ones a single redraw didn't cover.
  test.each([
    ["cross-stitch", "मशीन कैसे सीखती है"],
    ["etch-sketch", "मशीन कैसे सीखती है"],
    ["etch-sketch", "ভাষা भाषा 🎉"],
    ["cross-stitch", "தமிழ் עברית 日本語"],
  ])(
    "%s's first frame already has the fonts of %s",
    async (id, text) => {
      const draw = `const l = style("${id}", ctx, t + 5, m); l.surface(); l.title(${JSON.stringify(text)}); l.finish();`;
      const cold = await frames("cold", "", draw);
      // The render waits for what's loading before its first frame.
      const warm = await frames("warm", "for (const f of document.fonts) void f.load();", draw);
      expect(cold.length).toBe(4);
      expect(cold).toEqual(warm);
    },
    60_000,
  );

  test("etch-sketch draws a word that fills the frame in good time", async () => {
    // The page's clocks stand still in a render, but an event's own time doesn't. A
    // laptop takes well under a second; cell against cell it was 16, or no frame at all.
    const draw = `
      const now = () => new Event("x").timeStamp;
      for (const text of ["ভালোবাসা", "🎉"]) {
        const from = now();
        const l = style("etch-sketch", ctx, 5, m);
        l.title(text, { size: 300, y: 0.4 });
        const took = now() - from;
        if (took > 4000) throw new Error(text + " took " + Math.round(took) + " ms");
      }`;
    expect((await frames("big", "", draw, [1920, 1080], 0.1)).length).toBe(1);
  }, 60_000);
});
