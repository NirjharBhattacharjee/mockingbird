import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { Script } from "../../../packages/agents/src/index.ts";
import { edit } from "../../../packages/timeline/src/index.ts";
import { buildPage, dockShows, launch, type Page, removeDir, rendered } from "./browser.ts";
import { ffmpeg, LIVE as LIVE_VIEW, STILL } from "./pixels.ts";

/**
 * What the Colour tab shows on the real engine as the playhead crosses from clip to clip of one
 * file with a keyframe only every 250 frames: the live view never holds the clip before (#916),
 * and the graded still is the clip's own, framed as the render frames it (#955). With
 * MOCKINGBIRD_SHOTS set to a folder, it saves the page at each step.
 */

const root = mkdtempSync(join(tmpdir(), "web-colour-cuts-"));
const home = join(root, "home");
const saved = { home: process.env.MOCKINGBIRD_HOME, projects: process.env.MOCKINGBIRD_PROJECTS };

const projectFile = () => {
  const [f] = new Bun.Glob("**/videos/*/project.json").scanSync(join(home, "threads"));
  if (!f) throw new Error("the thread has no project file");
  return join(home, "threads", f);
};

/** Clips 1 and 3 are the same shot, clip 2 is zoomed, and clip 4 starts 240 frames past a keyframe. */
const CLIPS = [
  { from: 0, to: 3.24 },
  { from: 3.24, to: 7 },
  { from: 0, to: 3.24 },
  { from: 8, to: 11.5 },
];
const STARTS = CLIPS.map((_, i) => CLIPS.slice(0, i).reduce((t, c) => t + c.to - c.from, 0));

const script: Script = function* (turn) {
  const footage = join(root, "projects", "Cuts", "footage");
  mkdirSync(footage, { recursive: true });
  ffmpeg(
    ...["-f", "lavfi", "-i", "testsrc2=size=1920x1080:rate=30:duration=12"],
    ...["-vf", "noise=alls=8:allf=t,format=yuv420p", "-c:v", "libx264", "-preset", "veryfast"],
    ...["-g", "250", "-keyint_min", "250", "-sc_threshold", "0", join(footage, "far.mp4")],
  );
  const file = projectFile();
  const path = "../../footage/far.mp4";
  edit(
    file,
    CLIPS.map((c) => ({ op: "add" as const, type: "clip" as const, path, ...c })),
  );
  const effects = [{ name: "grade", look: "teal-orange" }];
  edit(
    file,
    CLIPS.map((_, i) => ({ op: "set" as const, id: `c${i + 1}`, effects })),
  );
  // The conversation's second video: one clip, zoomed. The first one's isn't.
  const second = join(file, "..", "..", "Second");
  mkdirSync(second, { recursive: true });
  cpSync(file, join(second, "project.json"));
  const rest = ["c2", "c3", "c4"].map((id) => ({ op: "remove" as const, id }));
  edit(join(second, "project.json"), [...rest, { op: "set", id: "c1", zoom: 2 }]);
  edit(file, [{ op: "set", id: "c2", zoom: 2 }]);
  yield { type: "text", id: "t1", delta: `Done: ${turn.text}` };
};

const LIVE = `document.querySelector("${LIVE_VIEW}")`;
const VIDEO = `document.querySelector("video")`;
const SHOWN = `(!!${LIVE} && !${LIVE}.closest(".invisible") && !!document.querySelector('[title^="Colour only"]'))`;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("Colour from clip to clip", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let server: { url: string; stop: () => Promise<void> | void };
  let page: Page;
  const shot = async (name: string) => {
    const shots = process.env.MOCKINGBIRD_SHOTS;
    if (!shots) return;
    mkdirSync(shots, { recursive: true });
    await page.shot(join(shots, `${name}.png`));
  };
  /** Pauses, presses clip `n` (from 1) in the tab's strip and waits for its own still. */
  const pick = async (n: number) => {
    await page.eval(`${VIDEO}.pause()`);
    await page.eval(`document.querySelector('[aria-label^="Clip ${n},"]').click()`);
    const s = Math.round((STARTS[n - 1] as number) * 10) / 10;
    const badge = ` · 0:${s.toFixed(1).padStart(4, "0")}`;
    await page.until(
      `document.querySelector('[aria-label^="Clip ${n},"]').ariaCurrent === "true"
        && document.querySelector('${STILL}') && document.querySelector("[data-graded-at]")?.textContent === "${badge}"`,
      20_000,
    );
  };

  beforeAll(async () => {
    mkdirSync(home, { recursive: true });
    const real = saved.home ?? join(homedir(), ".mockingbird");
    for (const d of ["bin", "models", "fonts"]) {
      if (existsSync(join(real, d))) symlinkSync(join(real, d), join(home, d));
    }
    process.env.MOCKINGBIRD_HOME = home;
    process.env.MOCKINGBIRD_PROJECTS = join(root, "projects");
    const { startServer } = await import("../../daemon/src/workspace/server.ts");
    const { scripted } = await import("../../../packages/agents/src/index.ts");
    server = await startServer({ home, agents: [scripted(script)], page: buildPage() });
    chrome = await launch();
    page = await chrome.open("about:blank");
    await page.view({ width: 1600, height: 1000, dark: true });
    await page.goto(server.url);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    await page.click("New project");
    await page.type('[role="dialog"] input', "Cuts");
    await page.click("Create", '[role="dialog"] button');
    await page.until(`document.querySelector("#message")`);
    await page.type("#message", "Add the clips");
    await page.click("Send");
    await page.until(`document.body.innerText.includes("Done: Add the clips")`, 60_000);
    await page.until(`document.querySelectorAll('[data-row="Clips"] button').length === 4`, 20_000);
    await page.click("Render a preview", "button:not(:disabled)");
    await page.until(rendered(""), 180_000);
    await dockShows(page, "Colour");
    await page.until(`${LIVE}?.dataset.lut && document.querySelector('${STILL}')`, 30_000);
  }, 300_000);
  afterAll(async () => {
    try {
      await chrome?.close();
      await server?.stop();
    } finally {
      for (const [k, v] of [
        ["MOCKINGBIRD_HOME", saved.home],
        ["MOCKINGBIRD_PROJECTS", saved.projects],
      ] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      await removeDir(root);
    }
  });

  test("a clip picked in the strip has its own zoom, not the clip before's", async () => {
    await pick(1);
    expect(await page.eval<boolean>(`!!document.querySelector("[data-graded-frame]")`)).toBe(false);
    await pick(2);
    await shot("cut-zoom");
    expect(await page.eval<boolean>(`!!document.querySelector("[data-graded-frame]")`)).toBe(true);
  }, 60_000);

  test("two clips of the same moment and grade each get their picture", async () => {
    for (const n of [1, 3, 1]) await pick(n);
    await shot("same-shot");
  }, 90_000);

  test("while it plays, the live view is never the clip before, and it comes back", async () => {
    await pick(1);
    await page.until(`${LIVE}.dataset.at === "0.00"`, 20_000);
    // Each painted frame: the player's moment, the live view's, and whether that one shows.
    const seen = await page.eval<[number, number, boolean][]>(`new Promise((done) => {
      const v = ${VIDEO};
      const out = [];
      const stop = () => { v.pause(); done(out); };
      const step = () => {
        out.push([v.currentTime, Number(${LIVE}.dataset.at), ${SHOWN}]);
        if (v.ended || v.currentTime > ${(STARTS[3] as number) + 3.3}) stop();
        else setTimeout(() => requestAnimationFrame(step), 30);
      };
      v.muted = true;
      v.play().then(step);
    })`);
    let [old, longest] = [0, 0];
    const live = [0, 0, 0, 0];
    for (const [t, at, on] of seen) {
      const i = STARTS.findLastIndex((s) => s <= t + 1e-4);
      const off = Math.abs(at - ((CLIPS[i]?.from ?? 0) + t - (STARTS[i] as number)));
      // Half a second: a busy machine's page paints late.
      old = on && off > 0.5 ? old + 1 : 0;
      longest = Math.max(longest, old);
      if (on && off <= 0.5) live[i] = (live[i] ?? 0) + 1;
    }
    console.log(
      `live view: ${longest} wrong in a row, right in ${live}, of ${seen.length} samples`,
    );
    // One is the frame painted as the cut comes; the bug held the old clip until a seek landed.
    expect(longest).toBeLessThanOrEqual(2);
    // Clip 4 starts deep between two keyframes. On a machine too slow for it the player's shows.
    expect((live[0] ?? 0) + (live[1] ?? 0) + (live[2] ?? 0)).toBeGreaterThan(0);
  }, 60_000);

  test("with its graphics context lost, the live view steps aside", async () => {
    await pick(1);
    await page.eval(`${VIDEO}.play()`);
    await page.until(SHOWN, 10_000);
    await page.eval(
      `${LIVE}.getContext("webgl2").getExtension("WEBGL_lose_context").loseContext()`,
    );
    await page.until(`${VIDEO}.currentTime > 1`, 20_000);
    await shot("context-lost");
    expect(await page.eval<boolean>(SHOWN)).toBe(false);
    // Nor does it come back black on the next play.
    await pick(1);
    await page.eval(`${VIDEO}.play()`);
    await page.until(`${VIDEO}.currentTime > 1`, 20_000);
    expect(await page.eval<boolean>(SHOWN)).toBe(false);
  }, 60_000);

  test("another video chosen has its own clip's zoom", async () => {
    await pick(1);
    // The timeline is where a video is chosen.
    await dockShows(page, "Timeline");
    await page.until(`document.querySelector('[aria-label="Which video"]')`);
    await page.eval(`document.querySelector('[aria-label="Which video"]').click()`);
    await page.click("Second", '[role="option"]');
    await dockShows(page, "Colour");
    await page.until(`document.querySelectorAll('[aria-label="Clips"] button').length === 1`);
    await page.until(`document.querySelector('${STILL}')`, 20_000);
    await shot("other-video");
    expect(await page.eval<boolean>(`!!document.querySelector("[data-graded-frame]")`)).toBe(true);
  }, 60_000);
});
