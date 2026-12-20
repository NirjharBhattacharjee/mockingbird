import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { Script } from "../../../packages/agents/src/index.ts";
import { edit } from "../../../packages/timeline/src/index.ts";
import { buildPage, dockShows, launch, type Page, removeDir, rendered } from "./browser.ts";
import { meanDiff } from "./pixels.ts";

/**
 * The colour tab's live view (#543) on the real workspace server and engine:
 * a graded log clip plays through the engine's own LUT on a canvas over the
 * player, and a frame of it, read back off the canvas while paused, is the
 * engine's still of that moment within a small mean difference.
 */

const root = mkdtempSync(join(tmpdir(), "web-colour-live-"));
const home = join(root, "home");
const saved = { home: process.env.MOCKINGBIRD_HOME, projects: process.env.MOCKINGBIRD_PROJECTS };

const ffmpeg = (...args: string[]) => {
  const made = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
  if (made.exitCode !== 0) throw new Error(made.stderr.toString());
};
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

/** An image element or canvas `selector` picks, drawn at 640×360, as base64 RGB. */
const pixels = (page: Page, selector: string) =>
  page.eval<string>(`(() => {
    const c = document.createElement("canvas");
    c.width = 640;
    c.height = 360;
    const x = c.getContext("2d");
    x.drawImage(document.querySelector(${JSON.stringify(selector)}), 0, 0, 640, 360);
    const d = x.getImageData(0, 0, 640, 360).data;
    let s = "";
    for (let i = 0; i < d.length; i += 4) s += String.fromCharCode(d[i], d[i + 1], d[i + 2]);
    return btoa(s);
  })()`);
const picture = () => join(root, "projects", "Live", "footage", "card.png");
/** A real reload, with the colour tab's layout kept. */
const reload = async (page: Page) => {
  await page.eval("window.old = true; location.reload()");
  await page.until(`!window.old && document.documentElement.dataset.ready === "true"`);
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
      await page.eval(`document.querySelector("video").currentTime = 2`);
      await page.until(`${BADGE} === " · 0:02.0"`, 20_000);
      await page.until(`document.querySelector('img[data-graded="after"]')?.complete`, 20_000);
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

      // Read only once a frame is on the canvas: the page's `data-at` says a frame was asked for, and
      // CI read an empty canvas once (152 in 255) right after it. `data-fixed` is the file's tags applied.
      await page.until(`${LIVE}.dataset.fixed !== undefined && ${DRAWN}`, 20_000);
      const live = Buffer.from(await pixels(page, "canvas[data-live]"), "base64");
      const still = Buffer.from(await pixels(page, 'img[data-graded="after"]'), "base64");
      const diff = meanDiff(live, still);
      console.log(`colour: live view vs engine still mean difference ${diff.toFixed(2)} in 255`);
      // 3.05 on this Mac. Most of it is the still's: against the exact LUT result (the frame
      // decoded at 16 bits, through the same .cube) the live view is 1.09 off and the still 2.71,
      // its 8-bit YUV and JPEG pulling red and blue down about 1.8.
      expect(diff).toBeLessThanOrEqual(4);

      // Playing, the live frame takes the still's place and moves with the video.
      await page.eval(`document.querySelector("video").play()`);
      await page.until(`document.querySelector("[data-live]")?.closest(".invisible") === null`);
      await page.until(`!document.querySelector('img[data-graded="after"]')`);
      await page.until(`Number(${LIVE}.dataset.at) > 2.2`, 10_000);
      // The badge itself: the project is called "Live" too.
      expect(
        await page.eval<string>(`document.querySelector('[title^="Colour only"]')?.textContent`),
      ).toBe("Live");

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
