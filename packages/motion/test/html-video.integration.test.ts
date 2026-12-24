import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderHtml } from "../src/index.ts";
import { chrome } from "./find-chrome.ts";

const dir = mkdtempSync(join(tmpdir(), "html-video-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function ffmpeg(...args: string[]): void {
  const { exitCode, stderr } = Bun.spawnSync(["ffmpeg", "-v", "error", "-y", ...args]);
  if (exitCode !== 0) throw new Error(stderr.toString());
}

/** A page that only draws the video, and one laid over it that shows nothing. */
const PAGES = {
  drawn: `<canvas id="c" width="96" height="32"></canvas><script>
    mockingbird.drawVideo = true;
    const ctx = document.getElementById("c").getContext("2d");
    mockingbird.draw = (t, m) => ctx.drawImage(m.video, 0, 0);
  </script>`,
  under: "",
};
function page(mode: keyof typeof PAGES): string {
  const path = join(dir, `${mode}.html`);
  writeFileSync(path, `<!doctype html><html><body style="margin:0">${PAGES[mode]}</body></html>`);
  return path;
}

const size = { width: 96, height: 32, fps: 10 };

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "renderHtml over a video (integration)",
  () => {
    const patches = [
      [222, 46, 30],
      [31, 158, 63],
      [32, 64, 207],
    ];
    test.each(["bt709", "bt601"])(
      "a page that draws a %s video keeps its colours (#869)",
      async (matrix) => {
        const video = join(dir, `${matrix}.mp4`);
        const tag = matrix === "bt709" ? "bt709" : "smpte170m";
        const colours = patches.map(([r, g, b], i) => {
          const hex = [r, g, b].map((v) => (v as number).toString(16).padStart(2, "0")).join("");
          return `drawbox=x=${i * 32}:w=32:h=32:color=0x${hex}:t=fill`;
        });
        ffmpeg(
          ...["-f", "lavfi", "-i", "color=black:s=96x32:r=10:d=0.3,format=rgb24", "-vf"],
          `${colours.join(",")},scale=out_color_matrix=${matrix}:out_range=tv,format=yuv420p`,
          ...["-colorspace", tag, "-color_primaries", tag, "-color_trc", tag, "-crf", "4", video],
        );
        const out = join(dir, `${matrix}-out.mp4`);
        await renderHtml(page("drawn"), { ...size, chrome: chrome(), out, duration: 0.3, video });
        const raw = Bun.spawnSync([
          ...["ffmpeg", "-v", "error", "-i", out, "-frames:v", "1"],
          ...["-vf", "scale=in_color_matrix=bt709", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
        ]).stdout;
        patches.forEach((want, i) => {
          const at = (16 * 96 + i * 32 + 16) * 3;
          want.forEach((v, c) => {
            expect(Math.abs((raw[at + c] as number) - v)).toBeLessThanOrEqual(6);
          });
        });
      },
      60_000,
    );
});
