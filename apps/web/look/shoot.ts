import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "../test/browser.ts";
import { SIZES } from "../test/screens.ts";
import { serve } from "../test/serve.ts";

/** Pictures of every screen of a built page, the same each time the same page is shot. */

/** Runs before the page's own script: one moment in time, no chance, nothing that moves, and not Chrome's own video controls. */
const STILL = `(() => {
  localStorage.clear(); // the layout the screen before this one left
  const now = Date.UTC(2026, 0, 15, 12);
  const Real = Date;
  window.Date = class extends Real {
    constructor(...a) { super(...(a.length ? a : [now])); }
    static now() { return now; }
  };
  // The demo records its clip on every page, so its length, once it's known, is never quite the same.
  const { get: length } = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "duration");
  Object.defineProperty(HTMLVideoElement.prototype, "duration", {
    get() { return Number.isFinite(length.call(this)) ? 2 : length.call(this); },
  });
  let seed = 1;
  Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  addEventListener("DOMContentLoaded", () => {
    const style = document.createElement("style");
    style.textContent = "*, *::before, *::after { transition: none !important; animation: none !important; caret-color: transparent !important } video::-webkit-media-controls { display: none !important }";
    document.head.append(style);
  });
})()`;

/** A name for each picture, such as "colour-1440-dark", with what a person calls it. */
export const shots = () =>
  SIZES.flatMap(({ width, height, screens }) =>
    screens.flatMap((screen) =>
      [false, true].map((dark) => ({
        id: `${screen.name.replaceAll(" ", "-")}-${width}-${dark ? "dark" : "light"}`,
        name: `${screen.name[0]?.toUpperCase()}${screen.name.slice(1)}, ${width < 600 ? "phone" : "desktop"}, ${dark ? "dark" : "light"}`,
        screen,
        width,
        height,
        dark,
      })),
    ),
  );

export type Shot = ReturnType<typeof shots>[number];

/** Takes pictures until two in a row are the same, or for five seconds. */
async function settled(page: Page): Promise<Buffer> {
  let last = await page.png();
  for (const end = Date.now() + 5000; Date.now() < end; ) {
    await Bun.sleep(200);
    const next = await page.png();
    if (next.equals(last)) break;
    last = next;
  }
  return last;
}

/** Where the page shows a video, in the picture's pixels: two to one of the page's. */
const VIDEOS = `[...document.querySelectorAll("video, canvas[data-live]")]
  .filter((e) => e.checkVisibility())
  .map((e) => e.getBoundingClientRect())
  .map((r) => ({ x: Math.floor(r.x * 2), y: Math.floor(r.y * 2), w: Math.ceil(r.width * 2) + 1, h: Math.ceil(r.height * 2) + 1 }))`;

/** Two pictures of a page still loading are the same too. */
const LOADED = `!document.querySelector(".skeleton") && [...document.querySelectorAll("video")]
  .every((v) => v.readyState >= 2 || !v.src || v.error || v.preload === "none" || !v.checkVisibility())`;

/**
 * Shoots the page built in `dist` into `to`, on as many Chromes at once as `hands`. Beside each
 * picture goes a list of where it shows a video. Returns why each picture it couldn't take wasn't
 * taken, by its id.
 */
export async function shoot(dist: string, to: string, { hands = 3, only = shots() } = {}) {
  mkdirSync(to, { recursive: true });
  const failed = new Map<string, string>();
  const left = [...only];
  const hand = async () => {
    // A Chrome each: only one page in a Chrome has the keyboard, and the look depends on it.
    const { server, chrome, close } = await serve((req) => {
      const path = join(dist, new URL(req.url).pathname);
      const file = statSync(path, { throwIfNoEntry: false })?.isFile();
      return new Response(Bun.file(file ? path : join(dist, "index.html")));
    });
    const take = async ({ id, screen, width, height, dark }: Shot) => {
      const page = await chrome.open("about:blank");
      try {
        await page.first(STILL);
        await page.view({ width, height, dark });
        await page.goto(`http://127.0.0.1:${server.port}/?fake${screen.at}`);
        await page.until(`document.documentElement.dataset.ready === "true"`);
        await page.eval("document.fonts.ready.then(() => 0)");
        await screen.go?.(page);
        await page.until(LOADED);
        writeFileSync(join(to, `${id}.png`), await settled(page));
        writeFileSync(join(to, `${id}.json`), JSON.stringify(await page.eval(VIDEOS)));
      } finally {
        await page.close();
      }
    };
    try {
      for (let shot = left.shift(); shot; shot = left.shift()) {
        const { id } = shot;
        // Once more, for a page that was only slow.
        await take(shot)
          .catch(() => take(shot as Shot))
          .catch((e: Error) => failed.set(id, e.message.split("\n")[0] ?? ""));
      }
    } finally {
      await close();
    }
  };
  await Promise.all(Array.from({ length: Math.min(hands, left.length) }, hand));
  return failed;
}
