import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderHtml } from "../src/index.ts";
import { chrome } from "./find-chrome.ts";

const dir = mkdtempSync(join(tmpdir(), "every-frame-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const size = { width: 32, height: 32, fps: 10 };

function page(name: string, script: string): string {
  const path = join(dir, `${name}.html`);
  writeFileSync(
    path,
    `<!doctype html><body style="margin:0"><canvas id="c" width="32" height="32"></canvas><script>
     const x = c.getContext("2d"); ${script}</script></body>`,
  );
  return path;
}

/** The grey in the middle of each frame. */
function greys(video: string): number[] {
  const raw = Bun.spawnSync([
    ...["ffmpeg", "-v", "error", "-i", video, "-f", "rawvideo", "-pix_fmt", "gray", "-"],
  ]).stdout;
  return Array.from({ length: raw.length / 1024 }, (_, i) => raw[i * 1024 + 16 * 32 + 16] ?? -1);
}

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("mockingbird.everyFrame (#975)", () => {
  test("a page that remembers the video shows the frame from 10 frames ago", async () => {
    const video = join(dir, "ramp.mp4");
    // Each frame a shade lighter than the last.
    Bun.spawnSync([
      ...["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=black:s=32x32:r=10:d=3"],
      ...["-vf", "geq=lum=20+N*7:cb=128:cr=128", "-crf", "4", "-pix_fmt", "yuv420p", video],
    ]);
    const path = page(
      "ago",
      `mockingbird.drawVideo = true; mockingbird.everyFrame = true; const kept = [];
       mockingbird.draw = (t, m) => {
         const now = new OffscreenCanvas(32, 32);
         now.getContext("2d").drawImage(m.video, 0, 0);
         kept.push(now);
         x.drawImage(kept.at(-11) ?? kept[0], 0, 0);
       };`,
    );
    const out = join(dir, "ago.mp4");
    await renderHtml(path, { ...size, chrome: chrome(), out, duration: 3, video });
    const [shown, was] = [greys(out), greys(video)];
    expect(shown).toHaveLength(30);
    for (const [i, grey] of shown.entries())
      expect(Math.abs(grey - (was[Math.max(0, i - 10)] as number))).toBeLessThanOrEqual(3);
  }, 60_000);

  test("true draws each frame once in one tab, false only the frames a tab captures", async () => {
    // Each frame shows how many times its tab has drawn, 20 greys a draw.
    const count = (flag: string) =>
      page(
        `count${flag}`,
        `${flag} let n = 0; mockingbird.draw = () => { n++; x.fillStyle = "rgb(" + [n * 20, n * 20, n * 20] + ")"; x.fillRect(0, 0, 32, 32); };`,
      );
    const draws = async (flag: string, more = {}) => {
      const out = join(dir, "count.mp4");
      const options = { ...size, chrome: chrome(), out, duration: 0.8, tabs: 2, ...more };
      await renderHtml(count(flag), options);
      return greys(out).map((v) => Math.round(v / 20));
    };
    const all = [1, 2, 3, 4, 5, 6, 7, 8];
    expect(await draws("")).toEqual(all);
    expect(await draws("mockingbird.everyFrame = true;")).toEqual(all);
    expect(await draws("mockingbird.everyFrame = false;")).toEqual([1, 1, 2, 2, 3, 3, 4, 4]);
    // The frames before `start` aren't captured, so they aren't drawn either (#649).
    expect(await draws("mockingbird.everyFrame = false;", { start: 0.4 })).toEqual([1, 1, 2, 2]);
    expect(await draws("", { start: 0.4 })).toEqual([5, 6, 7, 8]);
  }, 60_000);
});
