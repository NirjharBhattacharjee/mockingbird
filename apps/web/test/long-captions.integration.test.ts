import { expect, test } from "bun:test";
import { join } from "node:path";
import { launch } from "./browser.ts";

test.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "an hour of captions isn't drawn again on each frame the video plays (#944)",
  async () => {
    const built = await Bun.build({
      entrypoints: [join(import.meta.dir, "long-captions-page.tsx")],
      define: { "process.env.NODE_ENV": '"production"' },
    });
    const script = await built.outputs[0]?.text();
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: (req) =>
        new URL(req.url).pathname === "/page.js"
          ? new Response(script, { headers: { "content-type": "text/javascript" } })
          : new Response('<!doctype html><body><script type="module" src="/page.js"></script>', {
              headers: { "content-type": "text/html" },
            }),
    });
    const chrome = await launch();
    try {
      const page = await chrome.open(`http://127.0.0.1:${server.port}/`);
      const word = (n: number) => `document.querySelectorAll("[data-word]")[${n}]`;
      await page.until(word(8999));
      const played = await page.eval<{ reads: number; ms: number }>("window.play(30)");
      console.log(`9,000 words: ${played.ms.toFixed(2)} ms a frame`);
      expect(played.reads).toBe(0);

      // A word pressed after that is the one picked, by the page as it is now and not as it was.
      await page.eval(`${word(4000)}.click()`);
      await page.until(`${word(4000)}.getAttribute("aria-pressed") === "true"`);
      expect(await page.eval("window.sought")).toEqual([[30, 1600]]);
      await page.eval(`${word(10)}.click()`);
      await page.until(`${word(10)}.getAttribute("aria-pressed") === "true"`);
      expect(await page.eval(`document.querySelectorAll('[aria-pressed="true"]').length`)).toBe(1);
      expect(await page.eval(`document.querySelector('[data-hand="Fixed word"]').value`)).toBe(
        "word10",
      );
      // The agent starts working: the words are locked.
      await page.eval("window.lock(true)");
      await page.until(`${word(10)}.disabled && ${word(8999)}.disabled`);
    } finally {
      await chrome.close();
      server.stop(true);
    }
  },
  30_000,
);
