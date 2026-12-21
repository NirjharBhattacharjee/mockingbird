import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, statSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { Script } from "../../../packages/agents/src/index.ts";
import { edit } from "../../../packages/timeline/src/index.ts";
import { buildPage, dockShows, launch, type Page, removeDir, rendered } from "./browser.ts";
import { ffmpeg, inside, meanDiff } from "./pixels.ts";

/**
 * The colour tab's live view and still against the render (#633), on one
 * graded log clip of colour bars tagged full range:
 * 1. paused, a frame of the live view is the engine's still, for that file,
 *    for a Rec.709 one tagged BT.601, and for the log file with its tags in
 *    the MP4's `colr` box too, as a camera writes them, which the pinned
 *    Chrome follows and the live view turns back (#639);
 * 2. in a 9:16 render whose focus moves across, the live view, read while
 *    it plays, is the render's frame of that moment, and so is the still;
 * 3. with a split layout, the still and the live view are the render's two
 *    stacked halves.
 * Each comparison logs a mean difference in 255, and the asserts come last,
 * so a run on an older page prints every number.
 */

const root = mkdtempSync(join(tmpdir(), "web-colour-frame-live-"));
const home = join(root, "home");
const saved = { home: process.env.MOCKINGBIRD_HOME, projects: process.env.MOCKINGBIRD_PROJECTS };
const [W, H] = [54, 96];

/**
 * A picture's area as `w`×`h` RGB bytes: `crop` is ffmpeg's crop, or none for the whole;
 * `under` keeps only what the player's overlays leave bare (`inside`).
 */
const small = (input: string[], crop?: string, w = W, h = H, under = false) =>
  ffmpeg(
    ...input,
    ...[
      "-frames:v",
      "1",
      "-vf",
      [crop, under && inside, `scale=${w}:${h}`].filter(Boolean).join(","),
    ],
    ...["-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
  );
const projectFile = () => {
  const [f] = new Bun.Glob("**/videos/*/project.json").scanSync(join(home, "threads"));
  if (!f) throw new Error("the thread has no project file");
  return join(home, "threads", f);
};
/** The newest draft render. */
const draft = () => {
  const dir = join(projectFile(), "..");
  const all = readdirSync(dir).filter((f) => /-draft-\d+\.mp4$/.test(f));
  all.sort((a, b) => statSync(join(dir, b)).mtimeMs - statSync(join(dir, a)).mtimeMs);
  return join(dir, all[0] as string);
};

const script: Script = function* (turn) {
  const footage = join(root, "projects", "Live", "footage");
  mkdirSync(footage, { recursive: true });
  // Flat bars like S-Log3, their code values kept but the file tagged full range, as some cameras write it.
  ffmpeg(
    ...["-f", "lavfi", "-i", "smptehdbars=size=1920x1080:rate=30:duration=4"],
    ...["-vf", "eq=contrast=0.55:brightness=0.12,format=yuv420p"],
    ...["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"],
    ...["-color_range", "pc", join(footage, "log.mp4")],
  );
  // Plain bars whose only odd tag is the YUV matrix: BT.601, where the engine reads BT.709.
  ffmpeg(
    ...["-f", "lavfi", "-i", "smptehdbars=size=1920x1080:rate=30:duration=4"],
    ...["-vf", "format=yuv420p", "-colorspace", "smpte170m", "-color_primaries", "bt709"],
    ...["-color_trc", "bt709", "-color_range", "tv", join(footage, "matrix.mp4")],
  );
  // The log file's picture as it is, its tags also in a `colr` box.
  ffmpeg(
    ...["-i", join(footage, "log.mp4"), "-c", "copy", "-colorspace", "bt709"],
    ...["-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "pc"],
    join(footage, "boxed.mp4"),
  );
  edit(projectFile(), [{ op: "add", type: "clip", path: "../../footage/log.mp4", from: 0, to: 4 }]);
  const grade = { name: "grade", input: "slog3", look: "teal-orange" };
  edit(projectFile(), [{ op: "set", id: "c1", effects: [grade] }]);
  yield { type: "text", id: "t1", delta: `Done: ${turn.text}` };
};

/** An image or canvas `selector` picks, drawn at `w`×`h`, as RGB bytes, with the canvas's `at`. */
const pixels = async (page: Page, selector: string, w = W, h = H) => {
  const [at, b64] = await page.eval<[string, string]>(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    const c = document.createElement("canvas");
    c.width = ${w};
    c.height = ${h};
    const x = c.getContext("2d");
    x.drawImage(el, 0, 0, ${w}, ${h});
    const d = x.getImageData(0, 0, ${w}, ${h}).data;
    let s = "";
    for (let i = 0; i < d.length; i += 4) s += String.fromCharCode(d[i], d[i + 1], d[i + 2]);
    return [el.dataset.at ?? "", btoa(s)];
  })()`);
  return { at: Number(at), rgb: Buffer.from(b64, "base64") };
};
const LIVE = `document.querySelector("canvas[data-live]")`;
/** True once the live canvas holds any non-black pixel; it keeps its buffer, so this reads what was drawn. */
const DRAWN = `(() => {
  const gl = ${LIVE}.getContext("webgl2");
  const p = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
  gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, p);
  return p.some((v, i) => i % 4 < 3 && v > 0);
})()`;
const BADGE = `document.querySelector("[data-graded-at]")?.textContent`;
const reload = async (page: Page) => {
  await page.eval("window.old = true; location.reload()");
  await page.until(`!window.old && document.documentElement.dataset.ready === "true"`);
};
const renderDraft = async (page: Page) => {
  const before = await page.eval<string>(`document.querySelector("video")?.src ?? ""`);
  await page.click("Render a preview", "button:not(:disabled)");
  await page.until(rendered(before), 120_000);
};

/** The paused still at 1 s, as the page shows it in the render's 9:16 box, against the render's frame. */
const stillDiff = async (page: Page, name: string) => {
  await page.until(`document.querySelector("video").readyState >= 2`, 20_000);
  await page.eval(`document.querySelector("video").currentTime = 1`);
  await page.until(`${BADGE} === " · 0:01.0"`, 20_000);
  await page.until(`document.querySelector('img[data-graded="after"]')?.complete`, 20_000);
  await page.eval(
    `Promise.all([...document.querySelectorAll('img[data-graded="after"]')].map((i) => i.decode()))`,
  );
  const r = await page.eval<{ x: number; y: number; w: number; h: number }>(`(() => {
    const b = document.querySelector("video").getBoundingClientRect();
    const w = Math.min(b.width, (b.height * 9) / 16);
    const h = (w * 16) / 9;
    return { x: b.left + (b.width - w) / 2, y: b.top + (b.height - h) / 2, w, h };
  })()`);
  const shot = join(root, `${name}.png`);
  await page.shot(shot);
  const shots = process.env.MOCKINGBIRD_SHOTS;
  if (shots) {
    mkdirSync(shots, { recursive: true });
    await page.shot(join(shots, `${name}.png`));
  }
  // The screenshot is at twice the page's size; the player's control strip is left out, and
  // both pictures are cropped to what's under no overlay (CI read the stills 7 to 12 with them).
  const [x, y, w, h] = [r.x, r.y, r.w, r.h - 40].map((v) => Math.round(v * 2));
  const shown = small(["-i", shot], `crop=${w}:${h}:${x}:${y}`, W, H, true);
  const rendered = small(["-ss", "1", "-i", draft()], `crop=iw:ih*${h / 2 / r.h}:0:0`, W, H, true);
  return meanDiff(shown, rendered);
};

/** The live view paused at 2 s against the engine's still of the same frame, both whole, and the live view. */
const paused = async (page: Page) => {
  await page.until(`document.querySelector("video").readyState >= 2`, 20_000);
  await page.eval(`document.querySelector("video").currentTime = 2`);
  await page.until(`${BADGE} === " · 0:02.0"`, 20_000);
  await page.until(`document.querySelector('img[data-graded="after"]')?.complete`, 20_000);
  // `complete` isn't decoded (`stillDiff` decodes too): a read of the still came back black once, 155 in 255 off the live view.
  await page.eval(`document.querySelector('img[data-graded="after"]').decode()`);
  await page.until(`${LIVE}?.dataset.at === "2.00" && ${LIVE}.dataset.lut`, 20_000);
  // Until the file's tags are in, the frame is drawn as the browser decodes it (3.5 off, not 0.3, for the boxed one).
  await page.until(`${LIVE}.dataset.fixed !== undefined && ${DRAWN}`, 20_000);
  const live = await pixels(page, "canvas[data-live]", 160, 90);
  const still = await pixels(page, 'img[data-graded="after"]', 160, 90);
  return { diff: meanDiff(live.rgb, still.rgb), live: live.rgb };
};

/**
 * The live view read while it plays, twice. Against the render's frame of the same moment: with
 * the focus moving a frame is 3 to 5 in 255, and the live view's framing sits a frame behind
 * the render's, even paused (measured 3.7 to 7 at best, on this Mac): the nearest of the render's
 * frames from two before to the same stands for it, and a wrong framing is still tens off.
 * And against itself, which is exact (#773): the frame `dataset.at` says, read again after a
 * seek to it, is the frame read while playing. A `data-at` that ran ahead of the canvas, as
 * `currentTime` does, is a frame of focus off (2 to 6 in 255 on the old page).
 */
const FPS = 30;
const liveDiff = async (page: Page) => {
  await page.eval(`document.querySelector("video").currentTime = 1`);
  await page.until(`${LIVE}?.dataset.at === "1.00"`, 20_000);
  await page.eval(`document.querySelector("video").play()`);
  let render = 0;
  let exact = 0;
  for (const from of [1.5, 2, 2.5]) {
    await page.until(`Number(${LIVE}.dataset.at) > ${from}`, 10_000);
    const { at, rgb } = await pixels(page, "canvas[data-live]");
    await page.eval(`document.querySelector("video").pause()`);
    const frame = Math.round(at * FPS);
    if (!render) {
      const near = [-2, -1, 0].map((k) =>
        meanDiff(rgb, small(["-i", draft()], `select=eq(n\\,${Math.max(0, frame + k)})`)),
      );
      render = Math.min(...near);
    }
    // Away, then back to that frame (a quarter in, so the seek lands on it), to be drawn from a seek.
    await page.eval(`document.querySelector("video").currentTime = 0.2`);
    await page.until(`${LIVE}.dataset.at === "0.20"`, 20_000);
    await page.eval(`document.querySelector("video").currentTime = ${(frame + 0.25) / FPS}`);
    await page.until(`${LIVE}.dataset.at === "${(frame / FPS).toFixed(2)}"`, 20_000);
    const again = await pixels(page, "canvas[data-live]");
    exact = Math.max(exact, meanDiff(rgb, again.rgb));
    await page.eval(`document.querySelector("video").play()`);
  }
  await page.eval(`document.querySelector("video").pause()`);
  return { render, exact };
};

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the colour view against the render", () => {
  beforeAll(() => {
    mkdirSync(home, { recursive: true });
    const real = saved.home ?? join(homedir(), ".mockingbird");
    for (const d of ["bin", "models", "fonts"]) {
      if (existsSync(join(real, d))) symlinkSync(join(real, d), join(home, d));
    }
    process.env.MOCKINGBIRD_HOME = home;
    process.env.MOCKINGBIRD_PROJECTS = join(root, "projects");
  });
  afterAll(() => {
    for (const [k, v] of [
      ["MOCKINGBIRD_HOME", saved.home],
      ["MOCKINGBIRD_PROJECTS", saved.projects],
    ] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    return removeDir(root);
  });

  test("full-range log, a moving reframe and a split", async () => {
    const { startServer } = await import("../../daemon/src/workspace/server.ts");
    const { scripted } = await import("../../../packages/agents/src/index.ts");
    const server = await startServer({ home, agents: [scripted(script)], page: buildPage() });
    const chrome = await launch();
    const diffs: Record<string, number> = {};
    try {
      const page = await chrome.open("about:blank");
      await page.view({ width: 1600, height: 1000, dark: true });
      await page.goto(server.url);
      await page.until(`document.documentElement.dataset.ready === "true"`);
      await page.click("New project");
      await page.type('[role="dialog"] input', "Live");
      await page.click("Create", '[role="dialog"] button');
      await page.until(`document.querySelector("#message")`);
      await page.type("#message", "Add the clip");
      await page.click("Send");
      await page.until(`document.body.innerText.includes("Done: Add the clip")`, 30_000);
      await renderDraft(page);

      // 1. The whole frame, paused: the live view against the engine's still.
      await dockShows(page, "Colour");
      const range = await paused(page);
      diffs.range = range.diff;

      // 2. The same with a Rec.709 file tagged BT.601 (smpte170m): only the YUV matrix differs.
      const [log, matrix] = ["../../footage/log.mp4", "../../footage/matrix.mp4"] as const;
      const look = (input: string) => ({ name: "grade", input, look: "teal-orange" });
      edit(projectFile(), [
        { op: "relink", from: log, to: matrix },
        { op: "set", id: "c1", effects: [look("rec709")] },
      ]);
      await reload(page);
      await renderDraft(page);
      diffs.matrix = (await paused(page)).diff;

      // 2b. The log file tagged in its `colr` box too, which the pinned Chrome reads full range.
      const boxed = "../../footage/boxed.mp4";
      edit(projectFile(), [
        { op: "relink", from: matrix, to: boxed },
        { op: "set", id: "c1", effects: [look("slog3")] },
      ]);
      await reload(page);
      await renderDraft(page);
      // Its live view against the plain log file's, which the pinned Chrome reads as the engine does.
      diffs.boxed = meanDiff((await paused(page)).live, range.live);

      // 3. 9:16, the focus moving from left to right over the clip.
      edit(projectFile(), [
        { op: "relink", from: boxed, to: log },
        { op: "set", id: "c1", effects: [look("slog3")] },
        { op: "set", size: "1080x1920" },
        {
          op: "set",
          id: "c1",
          focus: { x: 0.15, y: 0.5 },
          moves: [{ at: 4, focus: { x: 0.85, y: 0.5 }, ease: "linear" }],
        },
      ]);
      await reload(page);
      await renderDraft(page);
      await page.until(
        `document.querySelector("video").videoHeight > document.querySelector("video").videoWidth`,
      );
      diffs.movesStill = await stillDiff(page, "moves-still");
      const moving = await liveDiff(page);
      diffs.movesLive = moving.render;
      diffs.movesExact = moving.exact;

      // 4. A split: the bars' left half on top, their right half under it.
      edit(projectFile(), [
        {
          op: "set",
          split: { top: { x: 0, y: 0, w: 0.5, h: 1 }, bottom: { x: 0.5, y: 0, w: 0.5, h: 1 } },
        },
      ]);
      await reload(page);
      await renderDraft(page);
      diffs.splitStill = await stillDiff(page, "split-still");
      diffs.splitLive = (await liveDiff(page)).render;
    } finally {
      for (const [k, v] of Object.entries(diffs)) {
        console.log(`colour vs render, ${k}: mean difference ${v.toFixed(2)} in 255`);
      }
      await chrome.close();
      await server.stop();
    }
    // Regression guards, not fixes: 5.90 and 2.81 on this Mac, as on the base. The pinned Chrome
    // reads both files as the engine does: the full-range one as video range, the BT.601 one as BT.709.
    expect(diffs.range).toBeLessThan(7);
    expect(diffs.matrix).toBeLessThan(4);
    // The fix (#639): the pinned Chrome follows a `colr` box, and the live view turns that back.
    expect(diffs.boxed).toBeLessThan(1.5);
    // The same frame read twice: the same pixels but for the LUT's rounding.
    expect(diffs.movesExact).toBeLessThan(0.5);
    for (const k of ["movesStill", "movesLive", "splitStill", "splitLive"]) {
      expect(diffs[k]).toBeLessThan(15);
    }
  }, 400_000);
});
