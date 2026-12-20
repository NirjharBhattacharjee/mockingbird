import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { Script } from "../../../packages/agents/src/index.ts";
import { edit } from "../../../packages/timeline/src/index.ts";
import { buildPage, dockShows, launch, removeDir } from "./browser.ts";

/**
 * The colour tab's still over a render that reframes its clip (#620): a
 * 16:9 clip of colour bars in a 9:16 video, its focus on the left. Paused,
 * the still the page shows has to be the render's frame, not the whole
 * source squeezed into the player. With MOCKINGBIRD_SHOTS set to a folder,
 * it saves the page.
 */

const root = mkdtempSync(join(tmpdir(), "web-colour-frame-"));
const home = join(root, "home");
const saved = { home: process.env.MOCKINGBIRD_HOME, projects: process.env.MOCKINGBIRD_PROJECTS };

const ffmpeg = (...args: string[]) => {
  const made = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
  if (made.exitCode !== 0) throw new Error(made.stderr.toString());
  return made.stdout;
};
/**
 * What the player draws over its picture: the "Ungraded · 0:01.0" badge at the top, Chrome's
 * native controls and their shadow along the bottom, and the rounded corners. Their look
 * changes from run to run on a loaded runner (CI read 12.98 or 15.08 on Windows, 13.23 or
 * 15.46 on Linux, from the same code), so both pictures are cropped to what's under none of them.
 */
const inside = "crop=iw*0.9:ih*0.68:iw*0.05:ih*0.1";
/** A picture's area as 54×96 RGB bytes: `crop` is ffmpeg's crop, or none for the whole. */
const small = (input: string[], crop?: string) =>
  ffmpeg(
    ...input,
    ...["-frames:v", "1", "-vf", [crop, inside, "scale=54:96"].filter(Boolean).join(",")],
    ...["-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
  );
const meanDiff = (a: Buffer, b: Buffer) => {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs((a[i] as number) - (b[i] as number));
  return sum / a.length;
};
const projectFile = () => {
  const [f] = new Bun.Glob("**/videos/*/project.json").scanSync(join(home, "threads"));
  if (!f) throw new Error("the thread has no project file");
  return join(home, "threads", f);
};

const script: Script = function* (turn) {
  const footage = join(root, "projects", "Bars", "footage");
  mkdirSync(footage, { recursive: true });
  ffmpeg(
    ...["-f", "lavfi", "-i", "smptehdbars=size=1920x1080:rate=30:duration=4"],
    ...["-vf", "format=yuv420p", join(footage, "bars.mp4")],
  );
  edit(projectFile(), [
    { op: "add", type: "clip", path: "../../footage/bars.mp4", from: 0, to: 4 },
    { op: "set", size: "1080x1920" },
    { op: "set", id: "c1", focus: { x: 0.25, y: 0.5 } },
  ]);
  yield { type: "tool", id: "u1", name: "edit", state: "running", input: { ops: [] } };
  yield { type: "tool", id: "u1", name: "edit", state: "done", output: "1 clip, 4.0s" };
  yield { type: "text", id: "t1", delta: `Done: ${turn.text}` };
};

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "the colour still over a reframed render",
  () => {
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

    test("the still is the render's 9:16 frame around the focus", async () => {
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
        await page.type('[role="dialog"] input', "Bars");
        await page.click("Create", '[role="dialog"] button');
        await page.until(`document.querySelector("#message")`);
        await page.type("#message", "Add the clip");
        await page.click("Send");
        await page.until(`document.body.innerText.includes("Done: Add the clip")`, 30_000);

        await page.click("Render the full video", "button:not(:disabled)");
        const dir = join(projectFile(), "..");
        const final = () => readdirSync(dir).find((f) => /-render-\d+\.mp4$/.test(f));
        for (let i = 0; i < 240 && !final(); i++) await Bun.sleep(500);
        await page.until(`!document.querySelector('[role="progressbar"]')`, 120_000);
        await page.until(`document.querySelector("video")?.videoHeight === 1920`, 60_000);

        await dockShows(page, "Colour");
        await page.eval(`document.querySelector("video").currentTime = 1`);
        await page.until(`document.querySelector('img[data-graded="after"]')?.complete`, 20_000);
        await page.until(`document.querySelector("[data-graded-at]")?.textContent === " · 0:01.0"`);
        // The 9:16 crop shows once the still's load has re-rendered the page; before that it's the whole 16:9 frame.
        await page.until(
          `document.querySelector("[data-graded-frame] img[data-graded]")?.complete`,
        );
        await page.eval(`document.querySelector('img[data-graded="after"]').decode()`);

        // Where the render's picture sits in the player: 9:16, as large as fits, in the middle.
        const r = await page.eval<{ x: number; y: number; w: number; h: number }>(`(() => {
        const b = document.querySelector("video").getBoundingClientRect();
        const w = Math.min(b.width, (b.height * 9) / 16);
        const h = (w * 16) / 9;
        return { x: b.left + (b.width - w) / 2, y: b.top + (b.height - h) / 2, w, h };
      })()`);
        const shot = join(root, "page.png");
        await page.shot(shot);
        const shots = process.env.MOCKINGBIRD_SHOTS;
        if (shots) {
          mkdirSync(shots, { recursive: true });
          await page.shot(join(shots, "colour-frame.png"));
        }
        // The screenshot is at twice the page's size.
        const [x, y, w, h] = [r.x, r.y, r.w, r.h].map((v) => Math.round(v * 2));
        const shown = small(["-i", shot], `crop=${w}:${h}:${x}:${y}`);
        const render = join(dir, final() as string);
        const rendered = small(["-ss", "1", "-i", render]);
        const diff = meanDiff(shown, rendered);
        console.log(`colour frame: page still vs render mean difference ${diff.toFixed(2)} in 255`);
        // Measured 2.68 locally; the whole 16:9 source squeezed in place of the render's frame reads 73.
        expect(diff).toBeLessThan(10);
      } finally {
        await chrome.close();
        await server.stop();
      }
    }, 240_000);
  },
);
