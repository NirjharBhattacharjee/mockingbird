import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initProject, newThread } from "@mockingbird/versions";
import { findChrome } from "../src/install/chrome.ts";
import { mcpTools } from "../src/mcp/tools.ts";

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("overlay pages (integration)", () => {
  const run = (args: Record<string, unknown>) => {
    const tool = mcpTools(
      async () => ({}),
      () => {},
    ).find((t) => t.name === "render");
    if (!tool) throw new Error("no render tool");
    return tool.run(args);
  };

  test.skipIf(!findChrome())(
    "an overlay page is laid over its clip with its transparency (#163)",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "mb-overlay-"));
      const home = process.env.MOCKINGBIRD_HOME;
      const chrome = process.env.MOCKINGBIRD_CHROME;
      try {
        // The Chrome found in the real home, which the empty one below doesn't have.
        process.env.MOCKINGBIRD_CHROME = findChrome();
        process.env.MOCKINGBIRD_HOME = join(dir, "home");
        const talk = join(dir, "talk.mp4");
        // Solid blue under a page that paints only its top half red.
        Bun.spawnSync([
          ...[
            "ffmpeg",
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            "color=c=blue:s=320x240:r=30:d=3",
          ],
          ...["-pix_fmt", "yuv420p", talk],
        ]);
        const page = join(dir, "card.html");
        writeFileSync(
          page,
          // Imports the kit the way the templates do: render fills in "KIT", as motion does.
          '<body style="margin:0"><div id="card" style="position:fixed;left:0;top:0;width:100%;height:50%"></div><script type="module">import { THEMES } from "KIT"; if (THEMES) document.getElementById("card").style.background = "red";</script></body>',
        );
        const project = join(dir, "edit.json");
        await mcpTools(
          async () => ({}),
          () => {},
        )
          .find((t) => t.name === "edit")
          ?.run({
            project,
            ops: [
              { op: "add", type: "clip", path: talk, from: 0, to: 3 },
              { op: "add", type: "overlay", page, clip: "c1", from: 1, to: 2 },
              // A project with graphics renders once the look is settled (#264).
              { op: "set", look: { skipped: true } },
            ],
          });
        await run({ project });
        const pixel = (t: number, y: number) => [
          ...Bun.spawnSync([
            ...[
              "ffmpeg",
              "-loglevel",
              "error",
              "-ss",
              String(t),
              "-i",
              join(dir, "edit-render-1.mp4"),
            ],
            ...[
              "-frames:v",
              "1",
              "-vf",
              `format=rgb24,crop=1:1:160:${y}`,
              "-f",
              "rawvideo",
              "-pix_fmt",
              "rgb24",
              "-",
            ],
          ]).stdout,
        ];
        const red = (rgb: number[]) => (rgb[0] ?? 0) > 200 && (rgb[2] ?? 255) < 60;
        const blue = (rgb: number[]) => (rgb[2] ?? 0) > 200 && (rgb[0] ?? 255) < 60;
        expect(red(pixel(1.5, 40))).toBe(true);
        expect(blue(pixel(1.5, 200))).toBe(true);
        expect(blue(pixel(0.5, 40))).toBe(true);
        expect(blue(pixel(2.5, 40))).toBe(true);
      } finally {
        if (home === undefined) delete process.env.MOCKINGBIRD_HOME;
        else process.env.MOCKINGBIRD_HOME = home;
        if (chrome === undefined) delete process.env.MOCKINGBIRD_CHROME;
        else process.env.MOCKINGBIRD_CHROME = chrome;
        rmSync(dir, { recursive: true, force: true });
      }
    },
    120_000,
  );

  test.skipIf(!findChrome())(
    "a split with no size has its page drawn tall, not landscape and cropped (#896)",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "mb-overlay-split-"));
      const home = process.env.MOCKINGBIRD_HOME;
      const chrome = process.env.MOCKINGBIRD_CHROME;
      try {
        process.env.MOCKINGBIRD_CHROME = findChrome();
        process.env.MOCKINGBIRD_HOME = join(dir, "home");
        const talk = join(dir, "talk.mp4");
        Bun.spawnSync([
          ...["ffmpeg", "-loglevel", "error", "-f", "lavfi"],
          ...["-i", "color=c=blue:s=1920x1080:r=30:d=1", "-pix_fmt", "yuv420p", talk],
        ]);
        // A red strip down the left edge, which a crop to the middle would lose.
        const page = join(dir, "card.html");
        writeFileSync(
          page,
          '<body style="margin:0"><div style="position:fixed;left:0;top:0;width:10%;height:100%;background:red"></div></body>',
        );
        const project = join(dir, "edit.json");
        const half = { x: 0, y: 0, w: 1, h: 0.5 };
        await mcpTools(
          async () => ({}),
          () => {},
        )
          .find((t) => t.name === "edit")
          ?.run({
            project,
            ops: [
              { op: "add", type: "clip", path: talk, from: 0, to: 1 },
              { op: "add", type: "overlay", page, clip: "c1", from: 0, to: 1 },
              { op: "set", split: { top: half, bottom: { ...half, y: 0.5 } } },
              { op: "set", look: { skipped: true } },
            ],
          });
        await run({ project });
        const rgb = [
          ...Bun.spawnSync([
            ...["ffmpeg", "-loglevel", "error", "-ss", "0.5"],
            ...["-i", join(dir, "edit-render-1.mp4"), "-frames:v", "1"],
            ...["-vf", "format=rgb24,crop=1:1:40:960", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
          ]).stdout,
        ];
        expect(rgb[0]).toBeGreaterThan(200);
        expect(rgb[2]).toBeLessThan(60);
      } finally {
        if (home === undefined) delete process.env.MOCKINGBIRD_HOME;
        else process.env.MOCKINGBIRD_HOME = home;
        if (chrome === undefined) delete process.env.MOCKINGBIRD_CHROME;
        else process.env.MOCKINGBIRD_CHROME = chrome;
        rmSync(dir, { recursive: true, force: true });
      }
    },
    120_000,
  );

  test.skipIf(!findChrome())(
    "a thread's caption page reads its cues and a picture in assets/, and the engine draws no captions (#974)",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "mb-overlay-cues-"));
      const home = process.env.MOCKINGBIRD_HOME;
      const chrome = process.env.MOCKINGBIRD_CHROME;
      try {
        process.env.MOCKINGBIRD_CHROME = findChrome();
        process.env.MOCKINGBIRD_HOME = join(dir, "home");
        const main = join(dir, "project");
        mkdirSync(join(main, "assets"), { recursive: true });
        const ffmpeg = (...args: string[]) =>
          Bun.spawnSync(["ffmpeg", "-loglevel", "error", ...args]).stdout;
        ffmpeg(
          "-f",
          "lavfi",
          "-i",
          "color=c=red:s=40x40:d=1",
          "-frames:v",
          "1",
          join(main, "assets", "dot.png"),
        );
        initProject(main);
        const video = join(newThread(main, "idea", join(dir, "threads")), "videos", "short");
        mkdirSync(video, { recursive: true });
        const talk = join(video, "talk.mp4");
        ffmpeg("-f", "lavfi", "-i", "color=c=blue:s=320x240:r=30:d=3", "-pix_fmt", "yuv420p", talk);
        // The picture top left; a green square top right while a cue is on.
        writeFileSync(
          join(video, "captions.html"),
          '<body style="margin:0"><img src="../../assets/dot.png" style="position:fixed;left:0;top:0"><div id="said" style="position:fixed;right:0;top:0;width:40px;height:40px"></div><script>mockingbird.draw = (t) => { document.getElementById("said").style.background = mockingbird.cues.some((c) => t >= c.start && t < c.end) ? "lime" : "transparent"; };</script></body>',
        );
        const project = join(video, "edit.json");
        await mcpTools(
          async () => ({}),
          () => {},
        )
          .find((t) => t.name === "edit")
          ?.run({
            project,
            ops: [
              { op: "add", type: "clip", path: talk, from: 0, to: 3 },
              {
                op: "add",
                type: "overlay",
                page: join(video, "captions.html"),
                clip: "c1",
                from: 1,
                to: 3,
              },
              { op: "set", captions: { draw: false }, look: { skipped: true } },
            ],
          });
        await run({ project, captions: "1\n00:00:01,500 --> 00:00:02,000\nSAID ALOUD" });
        const frame = (t: number, crop: string) => [
          ...ffmpeg(
            ...["-ss", String(t), "-i", join(video, "edit-render-1.mp4"), "-frames:v", "1"],
            ...["-vf", `format=rgb24,crop=${crop}`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
          ),
        ];
        const [r = 0, g = 255] = frame(1.7, "1:1:20:20");
        expect(r).toBeGreaterThan(200);
        expect(g).toBeLessThan(60);
        expect(frame(1.7, "1:1:300:20")[1]).toBeGreaterThan(200);
        expect(frame(2.5, "1:1:300:20")[1]).toBeLessThan(60);
        // Under the page's squares it's all the clip's blue: no caption was drawn on it.
        const rest = frame(1.7, "320:192:0:48");
        expect(rest).toHaveLength(320 * 192 * 3);
        expect(rest.filter((v, i) => i % 3 === 0 && v > 60)).toEqual([]);
      } finally {
        if (home === undefined) delete process.env.MOCKINGBIRD_HOME;
        else process.env.MOCKINGBIRD_HOME = home;
        if (chrome === undefined) delete process.env.MOCKINGBIRD_CHROME;
        else process.env.MOCKINGBIRD_CHROME = chrome;
        rmSync(dir, { recursive: true, force: true });
      }
    },
    120_000,
  );
});
