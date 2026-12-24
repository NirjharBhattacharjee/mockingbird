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

    // Picture and sound, in seconds: sound far shorter, a little shorter, and longer.
    const lengths = [
      [5, 2],
      [5, 4.8],
      [2, 5],
    ] as const;
    test.each(
      (["drawn", "under"] as const).flatMap((mode) =>
        lengths.map(([p, s]) => [mode, p, s] as const),
      ),
    )(
      "%s: %d s of picture with %d s of sound comes out whole (#886)",
      async (mode, picture, sound) => {
        const video = join(dir, `${picture}-${sound}.mp4`);
        ffmpeg(
          ...["-f", "lavfi", "-i", `color=blue:s=96x32:r=10:d=${picture}`],
          ...["-f", "lavfi", "-i", `sine=d=${sound}`, "-pix_fmt", "yuv420p", video],
        );
        const duration = Math.max(picture, sound);
        const out = join(dir, `${mode}-${picture}-${sound}.mp4`);
        expect(
          await renderHtml(page(mode), {
            ...size,
            chrome: chrome(),
            out,
            duration,
            video,
            audio: true,
          }),
        ).toBe(duration * 10);
        const raw = Bun.spawnSync([
          ...["ffmpeg", "-v", "error", "-i", out, "-map", "0:v", "-f", "rawvideo"],
          ...["-pix_fmt", "rgb24", "-"],
        ]).stdout;
        expect(raw.length / (96 * 32 * 3)).toBe(duration * 10);
        expect(raw[raw.length - 1]).toBeGreaterThan(200); // still the video's blue at the end
        const heard = Bun.spawnSync([
          ...["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries"],
          ...["stream=duration", "-of", "csv=p=0", out],
        ]).stdout.toString();
        expect(Math.abs(Number.parseFloat(heard) - sound)).toBeLessThan(0.1);
      },
      60_000,
    );

    test.each(["drawn", "under"] as const)(
      "%s: when ffmpeg ends early, drawing stops and its reason is shown (#886)",
      async (mode) => {
        const video = join(dir, "early.mp4");
        ffmpeg("-f", "lavfi", "-i", "color=blue:s=96x32:r=10:d=60", "-pix_fmt", "yuv420p", video);
        let drawn = 0;
        await expect(
          renderHtml(page(mode), {
            ...size,
            chrome: chrome(),
            out: join(dir, "no-such-folder", "out.mp4"),
            duration: 60,
            video,
            onFrame: (done) => {
              drawn = done;
            },
          }),
        ).rejects.toThrow(/ffmpeg couldn't encode .*No such file or directory/s);
        expect(drawn).toBeLessThan(300);
      },
      60_000,
    );
  },
);
