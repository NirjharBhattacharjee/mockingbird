import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { Script } from "../../../packages/agents/src/index.ts";
import { edit } from "../../../packages/timeline/src/index.ts";
import { buildPage, dockShows, launch, type Page, removeDir, rendered } from "./browser.ts";
import { compared, ffmpeg, LIVE as LIVE_VIEW, read, STILL, stillOf } from "./pixels.ts";

/**
 * The colour tab's live view (#543) on the real workspace server and engine:
 * a graded log clip plays through the engine's own LUT on a canvas over the
 * player, and a frame of it, read back off the canvas while paused, is the
 * engine's still of that moment within a small mean difference.
 */

const root = mkdtempSync(join(tmpdir(), "web-colour-live-"));
const home = join(root, "home");
const saved = { home: process.env.MOCKINGBIRD_HOME, projects: process.env.MOCKINGBIRD_PROJECTS };

const projectFile = () => {
  const [f] = new Bun.Glob("**/videos/*/project.json").scanSync(join(home, "threads"));
  if (!f) throw new Error("the thread has no project file");
  return join(home, "threads", f);
};

/** The agent: one turn puts a graded 4 s log clip on the timeline. */
const script: Script = function* (turn) {
  const footage = join(root, "projects", "Live", "footage");
  mkdirSync(footage, { recursive: true });
  // Colour bars with the contrast taken out, flat like S-Log3.
  ffmpeg(
    ...["-f", "lavfi", "-i", "smptehdbars=size=1280x720:rate=30:duration=4"],
    ...["-vf", "eq=contrast=0.55:brightness=0.12,format=yuv420p"],
    // Tagged BT.709 as a camera tags it: the browser decodes by the tag, the engine always as BT.709.
    ...["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"],
    join(footage, "log.mp4"),
  );
  edit(projectFile(), [{ op: "add", type: "clip", path: "../../footage/log.mp4", from: 0, to: 4 }]);
  const grade = { name: "grade", input: "slog3", look: "teal-orange", saturation: 1.3 };
  edit(projectFile(), [{ op: "set", id: "c1", effects: [grade] }]);
  yield { type: "text", id: "t1", delta: `Done: ${turn.text}` };
};

const picture = () => join(root, "projects", "Live", "footage", "card.png");
/** A real reload, with the colour tab's layout kept. */
const reload = async (page: Page) => {
  await page.eval("window.old = true; location.reload()");
  await page.until(`!window.old && document.documentElement.dataset.ready === "true"`);
};
const LIVE = `document.querySelector("${LIVE_VIEW}")`;
const BADGE = `document.querySelector("[data-graded-at]")?.textContent`;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the colour tab's live view", () => {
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

  test("plays the engine's LUT over the clip and matches the engine's still", async () => {
    const { startServer } = await import("../../daemon/src/workspace/server.ts");
    const { scripted } = await import("../../../packages/agents/src/index.ts");
    const server = await startServer({ home, agents: [scripted(script)], page: buildPage() });
    const chrome = await launch();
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
      await page.click("Render a preview", "button:not(:disabled)");
      await page.until(`document.querySelector("video")?.readyState >= 1`, 120_000);

      // The colour tab open, paused two seconds in: the still on top, the live frame under it.
      await dockShows(page, "Colour");
      await stillOf(page, 2);
      await page.until(`${LIVE}?.dataset.at === "2.00" && ${LIVE}.dataset.lut`, 20_000);
      const lut = await page.eval<string>(`${LIVE}.dataset.lut`);
      expect(decodeURIComponent(lut)).toContain('"look":"teal-orange"');
      // The LUT route answers again with a 304 for the LUT the page has.
      const etag = await page.eval<number>(`(async () => {
        const r = await fetch(${JSON.stringify(lut)});
        await r.text();
        return (await fetch(${JSON.stringify(lut)}, { headers: { "if-none-match": r.headers.get("etag") } })).status;
      })()`);
      expect(etag).toBe(304);

      const live = await read(page, LIVE_VIEW, 640, 360);
      const still = await read(page, STILL, 640, 360);
      const diff = compared("colour: live view vs engine still", live, still);
      // 3.05 on this Mac. Most of it is the still's: against the exact LUT result (the frame
      // decoded at 16 bits, through the same .cube) the live view is 1.09 off and the still 2.71,
      // its 8-bit YUV and JPEG pulling red and blue down about 1.8.
      expect(diff).toBeLessThanOrEqual(4);

      // With a hue curve, a drag shows the small LUT as it goes and the full one once it's let go (#894).
      const curve = `document.querySelector('input[aria-label="Hue/sat curve points"]')`;
      await page.click("Curves", '#dock-panel [role="tab"]');
      await page.click("Hue/sat", "#dock-panel [aria-label='Secondary curve'] button");
      await page.until(curve);
      await page.eval(`${curve}.focus(); ${curve}.select()`);
      await page.text("0/0.5 0.4/0.7 1/0.5");
      await page.key("Enter");
      await page.until(`decodeURIComponent(${LIVE}.dataset.lut).includes("hueSat")`, 20_000);
      await page.click("Basic", '#dock-panel [role="tab"]');
      const [x, y, w] = await page.eval<[number, number, number]>(`(() => {
        const s = document.querySelector('[role="slider"][aria-label="Exposure"]');
        s.scrollIntoView({ block: "center" });
        const b = s.getBoundingClientRect();
        return [b.x, b.y + b.height / 2, b.width];
      })()`);
      await page.eval(`window.luts = new Set(); window.seen = setInterval(() => luts.add(${LIVE}?.dataset.lut), 5);
        window.stills = []; new PerformanceObserver((l) => stills.push(...l.getEntries().map((e) => e.name).filter((n) => n.includes("/still?")))).observe({ type: "resource" })`);
      await page.mouse("down", x + w * 0.55, y);
      for (let i = 0; i < 40; i++) {
        await page.mouse("move", x + w * (0.55 + i / 400), y);
        await Bun.sleep(25);
      }
      await page.mouse("up", x + w * 0.65, y);
      const small = `[...luts].filter((l) => l?.endsWith("&moving=1"))`;
      await page.until(`${small}.length > 1`);
      await page.until(`!${LIVE}.dataset.lut.includes("moving")`, 20_000);
      // The stills on the way leave nothing kept (#891), and the settled one is asked for whole.
      await page.until(`stills.length > 1 && !stills.at(-1).includes("moving=1")`, 20_000);
      expect(await page.eval<boolean>(`stills.some((s) => s.includes("moving=1"))`)).toBe(true);
      await page.eval("clearInterval(seen)");

      // Playing, the live frame takes the still's place and moves with the video.
      await page.eval(`document.querySelector("video").play()`);
      await page.until(`document.querySelector("[data-live]")?.closest(".invisible") === null`);
      await page.until(`!document.querySelector('img[data-graded="after"]')`);
      await page.until(`Number(${LIVE}.dataset.at) > 2.2`, 10_000);
      // The badge itself: the project is called "Live" too.
      // Waited for: a slow page's view can be behind, and hidden, at any one instant (#1171).
      await page.until(`document.querySelector('[title^="Colour only"]')?.textContent === "Live"`);

      // The player's speed menu (#1132): the live view's video runs at its rate, and what
      // shows is the player's frame or the player's own picture.
      await page.eval(`(() => {
        const p = HTMLMediaElement.prototype;
        const rate = Object.getOwnPropertyDescriptor(p, "playbackRate");
        Object.defineProperty(p, "playbackRate", { ...rate, set(v) {
          if (!this.isConnected) window.liveRate = v;
          rate.set.call(this, v);
        } });
      })()`);
      for (const speed of [0.5, 1.5, 2]) {
        await page.eval(`(() => {
          const v = document.querySelector("video");
          v.pause(); v.currentTime = 0.2; v.playbackRate = ${speed};
        })()`);
        await page.until(`${LIVE}.dataset.at === "0.20"`, 20_000);
        await page.eval(`document.querySelector("video").play()`);
        await page.until(`window.liveRate === ${speed}`, 10_000);
        const off = await page.eval<number>(`new Promise((done) => {
          let worst = 0, last = 0, then = performance.now();
          const tick = () => {
            const v = document.querySelector("video"), c = ${LIVE}, now = performance.now();
            // The page hid or kept the view by the player's time a frame ago, and the player
            // has since moved on by the speed times that frame: longer on a slow machine (#1171).
            const moved = ${speed} * (now - then) / 1000;
            const d = c.closest(".invisible") ? 0 : Math.abs(c.dataset.at - v.currentTime) - moved;
            then = now;
            // Twice running: a frame drawn just before the page hides it is read once.
            worst = Math.max(worst, Math.min(d, last));
            last = d;
            if (v.currentTime < 3 && !v.paused) requestAnimationFrame(tick);
            else done(worst);
          };
          requestAnimationFrame(tick);
        })`);
        // 0.3 s (#916), and the frame or two the player's clock is ahead of what's drawn.
        expect(off, `at ${speed}x`).toBeLessThanOrEqual(0.4);
      }
      await page.eval(`document.querySelector("video").playbackRate = 1`);

      // An insert that fills the frame, from 3 s: the live view steps aside under it.
      await page.eval(`document.querySelector("video").pause()`);
      ffmpeg("-f", "lavfi", "-i", "color=c=navy:size=320x180", "-frames:v", "1", picture());
      edit(projectFile(), [{ op: "add", type: "insert", path: picture(), from: 3, to: 4 }]);
      // The file changed under the render, which is stale now: there's no live view over it.
      await reload(page);
      await page.until(`document.body.innerText.includes("from before the last change")`);
      await page.until(`document.querySelector("video")?.readyState >= 1`);
      await page.eval(`document.querySelector("video").currentTime = 1`);
      await page.until(`${BADGE} === " · 0:01.0"`, 20_000);
      expect(await page.eval<boolean>(`!!${LIVE}`)).toBe(false);

      // A new render of the timeline as it is: the live view is back, but not under the insert.
      const before = await page.eval<string>(`document.querySelector("video").src`);
      await page.click("Render a preview", "button:not(:disabled)");
      await page.until(rendered(before), 120_000);
      await page.eval(`document.querySelector("video").currentTime = 1`);
      await page.until(`${LIVE}?.dataset.at === "1.00" && ${LIVE}.dataset.lut`, 20_000);
      await page.eval(`document.querySelector("video").currentTime = 3.2`);
      await page.until(`${LIVE}.dataset.at === "3.20"`, 20_000);
      await page.eval(`document.querySelector("video").play()`);
      await page.until(`!document.querySelector('img[data-graded="after"]')`);
      expect(await page.eval<boolean>(`!!${LIVE}.closest(".invisible")`)).toBe(true);
    } finally {
      await chrome.close();
      await server.stop();
    }
  }, 240_000);
});
