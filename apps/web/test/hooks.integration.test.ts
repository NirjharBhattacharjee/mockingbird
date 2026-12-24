import { expect, test } from "bun:test";
import { join } from "node:path";
import { launch } from "./browser.ts";

test.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "only the open project's library counts: its font files, and when the video is fetched; and the arrows on a size (#463)",
  async () => {
    const built = await Bun.build({
      entrypoints: [join(import.meta.dir, "hooks-page.tsx")],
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
      const faces = `[...document.querySelectorAll("style")].some((s) => s.textContent.includes("@font-face"))`;
      await page.until(faces);
      await page.until("window.asked.videos === 1");

      // A no from before the person left doesn't say to wait for an agent that has finished.
      const returned = `document.querySelector("[data-returned]").textContent`;
      await page.until(returned);
      expect(await page.eval<string>(returned)).toBe(
        "Something you asked for before you left this conversation wasn't done.",
      );

      // The arrows on Size stop at the sizes a text can have.
      const arrows = (key: string) =>
        page.eval<string>(`(async () => {
          const size = document.querySelector('[data-hand="Size"]');
          for (let i = 0; i < 50; i++) {
            size.dispatchEvent(new KeyboardEvent("keydown", { key: "${key}", bubbles: true }));
            await new Promise((r) => setTimeout(r));
          }
          return size.value;
        })()`);
      expect(await arrows("ArrowUp")).toBe("4");
      expect(await arrows("ArrowDown")).toBe("0.25");

      // Another project's library changes: nothing is fetched, even past the once-a-second wait.
      await page.eval(`window.library("other")`);
      await Bun.sleep(1300);
      expect(await page.eval<number>("window.asked.videos")).toBe(1);
      await page.eval(`window.library("a")`);
      await page.until("window.asked.videos === 2");

      // A change answered at once lets the next one through (#1104).
      await page.eval(`window.ask("first")`);
      await Bun.sleep(100);
      await page.eval(`window.ask("second")`);
      await page.until(`window.made.join() === "first,second"`, 5000);

      // Another project, whose library hasn't answered: the last one's files are gone.
      await page.eval(`window.show("b")`);
      await Bun.sleep(100);
      expect(await page.eval<boolean>(faces)).toBe(false);
    } finally {
      await chrome.close();
      server.stop(true);
    }
  },
  30_000,
);
