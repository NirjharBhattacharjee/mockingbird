import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, statSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { Script } from "../../../packages/agents/src/index.ts";
import { edit } from "../../../packages/timeline/src/index.ts";
import { buildPage, dockShows, launch, type Page, removeDir, rendered } from "./browser.ts";
import { compared, ffmpeg, inside, LIVE as LIVE_VIEW, read, STILL, stillOf } from "./pixels.ts";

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
  // Plain bars whose only odd tag is the YUV matrix: BT.601, which the engine reads for Rec.709 (#1080).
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

const LIVE = `document.querySelector("${LIVE_VIEW}")`;
const reload = async (page: Page) => {
  await page.eval("window.old = true; location.reload()");
  await page.until(`!window.old && document.documentElement.dataset.ready === "true"`);
};
/**
 * Makes the page's two calibration clips (`decode.ts`) late, not playable, or held until
 * `letGo()`, as `reloadWith` says. While `midSeek` is set every video says it's seeking.
 * With `lateSeek` set, the live view's next seek has its events come after its frame, as on a
 * busy page (#1345), and `told` says they have.
 */
const CLIPS = `(() => {
  const src = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "src");
  Object.defineProperty(HTMLMediaElement.prototype, "src", { ...src, set(v) {
    const how = /calibrate-/.test(v) && sessionStorage.clips;
    if (how === "held") {
      const before = window.letGo;
      window.letGo = () => { before?.(); src.set.call(this, v); };
    } else if (how === "late") setTimeout(() => src.set.call(this, v), 6000);
    else src.set.call(this, how === "broken" ? "data:video/mp4,no" : v);
  } });
  const seeking = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "seeking");
  Object.defineProperty(HTMLMediaElement.prototype, "seeking", { ...seeking, get() {
    if (!window.midSeek) return seeking.get.call(this);
    window.asked = this;
    return true;
  } });
  const time = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "currentTime");
  Object.defineProperty(HTMLMediaElement.prototype, "currentTime", { ...time, set(v) {
    if (window.lateSeek && !this.isConnected) {
      window.lateSeek = false;
      const held = (name) => new Promise((done) => this.addEventListener(name, (e) => {
        e.stopImmediatePropagation();
        done();
      }, { capture: true, once: true }));
      const frame = new Promise((done) => this.requestVideoFrameCallback(done));
      Promise.all([held("seeking"), held("seeked"), frame]).then(() => {
        for (const name of ["seeking", "seeked"]) this.dispatchEvent(new Event(name));
        window.told = true;
      });
    }
    time.set.call(this, v);
  } });
})()`;
const reloadWith = async (page: Page, clips: "late" | "broken" | "held") => {
  await page.eval(`sessionStorage.clips = "${clips}"`);
  await reload(page);
};
const renderDraft = async (page: Page) => {
  const before = await page.eval<string>(`document.querySelector("video")?.src ?? ""`);
  await page.click("Render a preview", "button:not(:disabled)");
  await page.until(rendered(before), 120_000);
};

/** The paused still at 1 s, as the page shows it in the render's 9:16 box, against the render's frame. */
const stillDiff = async (page: Page, name: string) => {
  await stillOf(page, 1);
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
  return compared(`colour vs render, ${name}`, shown, rendered);
};

/** The live view paused at 2 s against the engine's still of the same frame, both whole, and the live view. */
const paused = async (page: Page, name: string) => {
  await stillOf(page, 2);
  await page.until(`${LIVE}?.dataset.at === "2.00" && ${LIVE}.dataset.lut`, 20_000);
  const live = await read(page, LIVE_VIEW, 160, 90);
  const still = await read(page, STILL, 160, 90);
  return { diff: compared(`live view vs still, ${name}`, live, still), live };
};

/**
 * The live view read while it plays, twice. Against the render's frame of the same moment: with
 * the focus moving a frame is 3 to 5 in 255 (3.7 on this Mac, against 8.4 a frame before and
 * 8.6 a frame after, since the render's moves stopped landing a frame early, #789): the render's
 * same frame stands for it, and a wrong framing is still tens off.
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
    const moving = await read(page, LIVE_VIEW, W, H);
    await page.eval(`document.querySelector("video").pause()`);
    const frame = Math.round(moving.at * FPS);
    if (!render) {
      const drawn = small(["-i", draft()], `select=eq(n\\,${frame})`);
      render = compared("live view vs render, playing", moving, drawn);
    }
    // Away, then back to that frame (half-way in: the first draw's label, from currentTime, isn't the frame's), to be drawn from a seek.
    await page.eval(`document.querySelector("video").currentTime = 0.2`);
    await page.until(`${LIVE}.dataset.at === "0.20"`, 20_000);
    await page.eval(`document.querySelector("video").currentTime = ${(frame + 0.5) / FPS}`);
    await page.until(`${LIVE}.dataset.at === "${(frame / FPS).toFixed(2)}"`, 20_000);
    const again = await read(page, LIVE_VIEW, W, H);
    exact = Math.max(exact, compared("live view playing vs sought", moving, again));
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
    let early = true;
    let late = "";
    try {
      const page = await chrome.open("about:blank");
      await page.view({ width: 1600, height: 1000, dark: true });
      await page.first(CLIPS);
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
      const range = await paused(page, "range");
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
      diffs.matrix = (await paused(page, "matrix")).diff;

      // 2b. The log file tagged in its `colr` box too, which the pinned Chrome reads full range,
      // learnt from clips that take 6 s to come, as on a busy computer (#1259).
      const boxed = "../../footage/boxed.mp4";
      edit(projectFile(), [
        { op: "relink", from: matrix, to: boxed },
        { op: "set", id: "c1", effects: [look("slog3")] },
      ]);
      await reloadWith(page, "late");
      await renderDraft(page);
      // Its live view against the plain log file's, which the pinned Chrome reads as the engine does.
      diffs.boxed = compared("boxed vs plain", (await paused(page, "boxed")).live, range.live);

      // 2c. The answer comes in the middle of a seek, when no frame is drawn: the live view
      // isn't said to be corrected until the seek's frame is.
      await reloadWith(page, "held");
      await page.until(`${LIVE}?.dataset.lut && window.letGo`, 20_000);
      await page.eval("window.midSeek = true; window.letGo()");
      await page.until("window.asked", 20_000);
      early = await page.eval<boolean>(`${LIVE}.dataset.fixed !== undefined`);
      await page.eval(`window.midSeek = false; window.asked.dispatchEvent(new Event("seeked"))`);
      await page.until(`${LIVE}.dataset.fixed !== undefined`);

      // 2d. A seek whose events come after its frame: the frame still goes by its own time.
      await stillOf(page, 2);
      await page.until(`${LIVE}.dataset.at === "2.00"`, 20_000);
      await page.eval(`window.lateSeek = true; document.querySelector("video").currentTime = 0.2`);
      await page.until("window.told", 20_000);
      late = await page.eval<string>(`${LIVE}.dataset.at`);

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
      // And with clips the browser can't play, the live view is still there.
      await reloadWith(page, "broken");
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
      await chrome.close();
      await server.stop();
    }
    // A guard, not a fix: 5.90 on this Mac. The pinned Chrome reads the file as the engine does, as video range.
    expect(diffs.range).toBeLessThan(7);
    // The pinned Chrome reads BT.709, and the live view turns that into the engine's BT.601: 3.53, or 5.46 left as it is.
    expect(diffs.matrix).toBeLessThan(4);
    // The fix (#639): the pinned Chrome follows a `colr` box, and the live view turns that back.
    // 0.28, or 3.53 when the late clips' answer is dropped (#1259).
    expect(diffs.boxed).toBeLessThan(1.5);
    // On the old page the view was said to be corrected with the uncorrected frame still on it.
    expect(early).toBe(false);
    // "0.22" on the old page, the moment sought (half-way into the frame), and it stayed so.
    expect(late).toBe("0.20");
    // The same frame read twice: the same pixels but for the LUT's rounding.
    expect(diffs.movesExact).toBeLessThan(0.5);
    for (const k of ["movesStill", "movesLive", "splitStill", "splitLive"]) {
      expect(diffs[k]).toBeLessThan(15);
    }
  }, 400_000);
});
