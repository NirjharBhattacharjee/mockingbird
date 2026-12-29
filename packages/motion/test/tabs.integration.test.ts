import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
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

/** The grey in the middle of each frame of `video`. */
function greysOf(video: string): number[] {
  const raw = Bun.spawnSync([
    ...["ffmpeg", "-v", "error", "-i", video, "-f", "rawvideo", "-pix_fmt", "gray", "-"],
  ]).stdout;
  return Array.from({ length: raw.length / 4096 }, (_, i) => raw[i * 4096 + 2080] ?? 0);
}

/** How many tabs drew `video`: the frames at its start that are their tab's first draw. */
const tabsOf = (video: string) =>
  greysOf(video).filter((g, _, [first]) => Math.abs(g - (first as number)) < 4).length;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("tabs (integration, #1357)", () => {
  const draw = async (page: string, more: object) => {
    const out = page.replace(".html", ".mp4");
    await renderHtml(page, { ...size, chrome: chrome(), out, ...more });
    return tabsOf(out);
  };

  test("a small limit draws in one tab, and a page on the GPU in four at most", async () => {
    const cores = availableParallelism();
    const memory = 4e9;
    expect(await draw(flat("little"), { memory: 1 })).toBe(1);
    expect(await draw(flat("eight"), { memory })).toBe(Math.min(8, cores));
    expect(await draw(webgl("gl"), { memory })).toBe(Math.min(4, cores));
    // One that's told how many has that many.
    expect(await draw(webgl("told"), { tabs: 5 })).toBe(5);
    // Drawn over in a Chrome for WebGPU, and then it's known before a tab has loaded.
    if (process.platform !== "darwin") return;
    const late = counting(
      "late",
      'const x = c.getContext("2d"); const o = document.createElement("canvas");',
      'if (n > 1) o.getContext("webgpu"); x.fillStyle = "rgb(" + [v, v, v] + ")"; x.fillRect(0, 0, 64, 64);',
    );
    expect(await draw(late, { memory })).toBe(Math.min(4, cores));
  }, 60_000);

  test("a tab lets go of what it's done with as it draws, not when Chrome gets to it", async () => {
    // White once what the page dropped in its 10th draw has gone. By then it's old: the junk made
    // around it has Chrome's quick clean-ups pass it over, and only a whole one finds it.
    const page = counting(
      "drops",
      'const x = c.getContext("2d"); let held = {}, junk; const old = new WeakRef(held);',
      `if (n < 10) for (let i = 0; i < 1e5; i++) junk = [i]; else held = undefined;
       x.fillStyle = old.deref() ? "black" : "white"; x.fillRect(0, 0, 64, 64);`,
    );
    const out = join(dir, "drops.mp4");
    await renderHtml(page, { ...size, duration: 8, tabs: 2, chrome: chrome(), out });
    const greys = greysOf(out);
    expect([greys.length, greys[0], greys.at(-1)]).toEqual([80, 0, 255]);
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

  // Its pages are Chrome's own children on a Mac.
  test.skipIf(process.platform !== "darwin")(
    "a draw whose tabs are killed ends at once, with the second it was at and what to do",
    async () => {
      let killed = 0;
      const onFrame = (done: number) => {
        if (done < 2 || killed) return;
        const listed = Bun.spawnSync(["ps", "-axo", "pid=,ppid=,command="]).stdout.toString();
        const rows = listed.split("\n").map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l) ?? []);
        const mine = rows.filter((r) => Number(r[2]) === process.pid).map((r) => r[1]);
        const pages = rows.filter((r) => mine.includes(r[2]) && r[3]?.includes("--type=renderer"));
        killed = pages.length;
        for (const [, pid] of pages) process.kill(Number(pid), "SIGKILL");
      };
      const started = performance.now();
      await expect(draw(flat("killed"), { duration: 60, onFrame })).rejects.toThrow(
        /^the page failed by .* s \(frame \d+\): one of Chrome's tabs stopped working, .* or make the page smaller or lighter$/,
      );
      expect(killed).toBeGreaterThan(0);
      expect(performance.now() - started).toBeLessThan(15_000);
    },
    30_000,
  );
});
