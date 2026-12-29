import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launchChrome, renderHtml } from "../src/index.ts";
import { chrome } from "./find-chrome.ts";

const dir = mkdtempSync(join(tmpdir(), "motion-tabs-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const size = { width: 64, height: 64, fps: 10, duration: 2 };

/** A page whose grey says how many times its tab has drawn, 10 greys a draw: with `n` tabs, frame i is draw i/n. */
function counting(name: string, setup: string, draw: string): string {
  const path = join(dir, `${name}.html`);
  writeFileSync(
    path,
    `<!doctype html><body style="margin:0"><canvas id="c" width="64" height="64"></canvas><script>
     mockingbird.everyFrame = false; let n = 0; ${setup}
     mockingbird.draw = () => { const v = ++n * 10; ${draw} };</script></body>`,
  );
  return path;
}
const flat = (name: string) =>
  counting(
    name,
    'const x = c.getContext("2d");',
    'x.fillStyle = "rgb(" + [v, v, v] + ")"; x.fillRect(0, 0, 64, 64);',
  );
const webgl = (name: string) =>
  counting(
    name,
    'const g = c.getContext("webgl", { preserveDrawingBuffer: true });',
    "g.clearColor(v / 255, v / 255, v / 255, 1); g.clear(g.COLOR_BUFFER_BIT);",
  );

/** How many tabs drew `video`: the frames at its start that are their tab's first draw. */
function tabsOf(video: string): number {
  const raw = Bun.spawnSync([
    ...["ffmpeg", "-v", "error", "-i", video, "-f", "rawvideo", "-pix_fmt", "gray", "-"],
  ]).stdout;
  const greys = Array.from({ length: raw.length / 4096 }, (_, i) => raw[i * 4096 + 2080] ?? 0);
  return greys.filter((g) => Math.abs(g - (greys[0] as number)) < 4).length;
}

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("tabs (integration, #1357)", () => {
  const draw = async (page: string, more: object) => {
    const out = page.replace(".html", ".mp4");
    await renderHtml(page, { ...size, chrome: chrome(), out, ...more });
    return tabsOf(out);
  };

  test("a small limit draws in one tab, and a WebGL page in no more than four", async () => {
    expect(await draw(flat("little"), { memory: 1 })).toBe(1);
    expect(await draw(webgl("gl"), { memory: 4e9 })).toBeLessThanOrEqual(4);
    // One that's told how many has that many.
    expect(await draw(webgl("told"), { tabs: 5 })).toBe(5);
  }, 60_000);

  test("a tab that crashes is said at once, by the tabs that are still drawing too", async () => {
    const browser = await launchChrome(chrome());
    try {
      const tab = async () => {
        const { targetId } = await browser.send<{ targetId: string }>("Target.createTarget", {
          url: "about:blank",
        });
        const { sessionId } = await browser.send<{ sessionId: string }>("Target.attachToTarget", {
          targetId,
          flatten: true,
        });
        return sessionId;
      };
      const [slow, crashes] = [await tab(), await tab()];
      const started = performance.now();
      const never = { expression: "new Promise(() => {})", awaitPromise: true };
      const waits = [slow, crashes].map((s) =>
        browser.send("Runtime.evaluate", never, s).catch((e: Error) => e.message),
      );
      browser.send("Page.crash", {}, crashes).catch(() => {});
      for (const said of await Promise.all(waits)) expect(said).toContain("ran short of memory");
      await expect(browser.send("Browser.getVersion")).rejects.toThrow("tabs stopped working");
      expect(performance.now() - started).toBeLessThan(5000);
    } finally {
      await browser.close();
    }
  }, 30_000);
});
