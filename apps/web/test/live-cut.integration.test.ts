import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { buildPage, dockShows, launch, type Page, removeDir, rendered } from "./browser.ts";
import { ffmpeg, LIVE, read } from "./pixels.ts";

/**
 * The Colour tab's live view shows the player's own frame on both sides of a cut (#1219): real
 * renders of clips that start between frames, each frame of the footage with its number on it.
 */

const RATES = { "24": 24, "29.97": 30000 / 1001, "60": 60 };
const LENGTHS = [1.013, 0.771, 0.529, 1.137, 0.683, 0.913, 1.021];
const BITS = 9;

const root = mkdtempSync(join(tmpdir(), "web-live-cut-"));
const footage = join(root, "projects", "Numbers", "footage");
/** The number a frame has on it: a bar for each bit, white for 1. */
const number = (rgb: Buffer) =>
  Array.from({ length: BITS }, (_, b) => ((rgb[(4 * BITS + b) * 3] as number) > 127 ? 1 << b : 0))
    // The rows are alike: the middle one is read.
    .reduce((a, b) => a + b, 0);

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the live view at a cut", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let server: { url: string; stop: () => Promise<void> | void };
  let page: Page;
  let file: string;
  const saved = process.env.MOCKINGBIRD_PROJECTS;

  beforeAll(async () => {
    process.env.MOCKINGBIRD_PROJECTS = join(root, "projects");
    const { startServer } = await import("../../daemon/src/workspace/server.ts");
    const { scripted } = await import("../../../packages/agents/src/index.ts");
    server = await startServer({
      home: join(root, "home"),
      agents: [scripted()],
      page: buildPage(),
      draft: () => ({ done: Promise.resolve(), stop() {} }),
    });
    chrome = await launch();
    page = await chrome.open("about:blank");
    await page.view({ width: 1440, height: 900 });
    await page.goto(server.url);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    await page.click("New project");
    await page.type('[role="dialog"] input', "Numbers");
    await page.click("Create", '[role="dialog"] button');
    await page.until(`document.body.innerText.includes("Nothing is on the timeline yet.")`);
    mkdirSync(footage, { recursive: true });
    for (const [name, rate] of Object.entries(RATES)) {
      const bar = `geq=lum='if(mod(floor(N/pow(2\\,floor(X*${BITS}/W)))\\,2)\\,235\\,16)':cb=128:cr=128`;
      ffmpeg(
        ...["-f", "lavfi", "-i", `color=black:s=360x202:r=${rate}:d=8,format=yuv420p`],
        ...["-vf", bar, "-c:v", "libx264", "-crf", "10", "-colorspace", "bt709"],
        ...["-color_primaries", "bt709", "-color_trc", "bt709", join(footage, `${name}.mp4`)],
      );
    }
    // A phone's: frames a few milliseconds off their places, and some missing.
    ffmpeg(
      ...["-i", join(footage, "60.mp4"), "-vf"],
      "select='not(eq(mod(n,23),5))',settb=1/600,setpts='PTS+floor(random(3)*5)'",
      ...["-fps_mode", "passthrough", "-enc_time_base", "1/600", "-video_track_timescale", "600"],
      ...["-c:v", "libx264", "-crf", "10", join(footage, "phone.mp4")],
    );
    const threads = join(root, "home", "threads");
    const [found] = new Bun.Glob("**/videos/*/project.json").scanSync(threads);
    file = join(threads, found ?? "");
  }, 120_000);
  afterAll(async () => {
    try {
      await chrome?.close();
      await server?.stop();
    } finally {
      if (saved === undefined) delete process.env.MOCKINGBIRD_PROJECTS;
      else process.env.MOCKINGBIRD_PROJECTS = saved;
      await removeDir(root);
    }
  });

  const FOOTAGE = [
    ["29.97", 1],
    ["60", 1.5],
    ["phone", 1],
  ] as const;
  const cases = FOOTAGE.flatMap(([source, speed]) =>
    Object.entries(RATES).map(([name, fps]) => [source, speed, name, fps] as const),
  );
  test.each(cases)(
    "%s footage at speed %p in a video of %s",
    async (source, speed, _name, fps) => {
      const { edit, load } = await import("../../../packages/timeline/src/index.ts");
      const { renderProject } = await import("../../daemon/src/render/project.ts");
      const { project } = load(file);
      const grade = { name: "grade", exposure: 0.01 };
      edit(file, [
        ...project.clips.map((c) => ({ op: "remove" as const, id: c.id })),
        ...LENGTHS.map((l, i) => ({
          ...{ op: "add" as const, type: "clip" as const, path: `../../footage/${source}.mp4` },
          ...{
            from: 0.7 + i * 0.913,
            to: 0.7 + i * 0.913 + l * speed,
            speed,
            effects: [grade],
          },
        })),
        { op: "set", fps },
      ]);
      const dir = dirname(file);
      for (const f of readdirSync(dir)) if (f.endsWith(".mp4")) rmSync(join(dir, f));
      const out = join(dir, `${dir.split(/[\\/]/).at(-1)}-render-1.mp4`);
      await renderProject(file, () => {}, out);
      const w = `scale=${BITS}:9:flags=neighbor`;
      const all = ffmpeg("-i", out, "-vf", w, "-f", "rawvideo", "-pix_fmt", "rgb24", "-");
      const frames = Array.from({ length: all.length / (BITS * 27) }, (_, n) =>
        number(all.subarray(n * BITS * 27)),
      );
      await page.eval("window.old = true; location.reload()");
      await page.until(`!window.old && document.documentElement.dataset.ready === "true"`);
      await page.until(rendered(""), 20_000);
      await dockShows(page, "Colour");
      const cuts = await page.eval<number[]>(`(async () => {
        const s = await (await fetch("/api/state")).json();
        const v = await (await fetch("/api/threads/" + s.projects[0].threads[0].id + "/video")).json();
        return v.timelines[0].clips.map((c) => c.shownFrom);
      })()`);
      const off: string[] = [];
      for (const c of cuts) {
        const first = Math.round(c * fps);
        for (const n of [first - 2, first - 1, first, first + 1, first + 7]) {
          if (n < 0) continue;
          await page.eval(`document.querySelector("video").currentTime = ${(n + 0.5) / fps}`);
          let got = -1;
          for (const end = Date.now() + 3000; got !== frames[n] && Date.now() < end; ) {
            await Bun.sleep(20);
            got = number((await read(page, LIVE, BITS, 9)).rgb);
          }
          if (got !== frames[n]) off.push(`${n - first} from the cut: ${got}, not ${frames[n]}`);
        }
      }
      expect(off).toEqual([]);
    },
    120_000,
  );
});
