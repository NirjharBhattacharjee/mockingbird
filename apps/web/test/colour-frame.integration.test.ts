import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { Script } from "../../../packages/agents/src/index.ts";
import { edit } from "../../../packages/timeline/src/index.ts";
import { buildPage, dockShows, launch, removeDir } from "./browser.ts";
import { compared, exactly, ffmpeg, inside, STILL, stillOf } from "./pixels.ts";

/**
 * The colour tab's still over a render that reframes its clip (#620): a
 * 16:9 clip of colour bars in a 9:16 video, its focus on the left. Paused,
 * the still the page shows has to be the render's frame, not the whole
 * source squeezed into the player, and every still it puts up on the way has
 * to be loaded and framed (#811). With MOCKINGBIRD_SHOTS set to a folder,
 * it saves the page.
 */

const root = mkdtempSync(join(tmpdir(), "web-colour-frame-"));
const home = join(root, "home");
const saved = { home: process.env.MOCKINGBIRD_HOME, projects: process.env.MOCKINGBIRD_PROJECTS };

/** A picture's area as 54×96 RGB bytes: `crop` is ffmpeg's crop, or none for the whole. */
const small = (input: string[], crop?: string) =>
  ffmpeg(
    ...input,
    ...["-frames:v", "1", "-vf", [crop, inside, exactly(54, 96)].filter(Boolean).join(",")],
    ...["-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
  );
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

        // Every still the page puts up, as it's put up: its moment, whether it's loaded and framed.
        await page.eval(`(() => {
          window.stills = [];
          new MutationObserver(() => {
            const i = document.querySelector(${JSON.stringify(STILL)});
            if (!i || i.src === window.stills.at(-1)?.src) return;
            const at = document.querySelector("[data-graded-at]").textContent;
            window.stills.push({ src: i.src, at, loaded: i.complete && i.naturalWidth > 0, framed: !!i.closest("[data-graded-frame]") });
          }).observe(document.body, { subtree: true, childList: true, attributeFilter: ["src"] });
        })()`);
        await dockShows(page, "Colour");
        await page.until("window.stills.length === 1", 20_000);
        await stillOf(page, 1);
        const put = await page.eval<Record<string, unknown>[]>(
          "window.stills.map(({ src, ...s }) => s)",
        );
        expect(put).toEqual([
          { at: " · 0:00.0", loaded: true, framed: true },
          { at: " · 0:01.0", loaded: true, framed: true },
        ]);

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
        const diff = compared("colour frame: page still vs render", shown, rendered);
        // Measured 2.68 locally; the whole 16:9 source squeezed in place of the render's frame reads 73.
        expect(diff).toBeLessThan(10);

        // Before and after: the frame as shot is framed as the render is too, on the same spot.
        await page.eval(`document.querySelector('[aria-label="Before and after"]').click()`);
        await page.until(
          `document.querySelectorAll("[data-wipe] [data-graded-frame] img").length === 2`,
        );
        const both = await page.eval<number[][]>(
          `[...document.querySelectorAll("[data-wipe] img")].map((i) => { const b = i.getBoundingClientRect(); return [b.x, b.y, b.width, b.height]; })`,
        );
        expect(both[0]).toEqual(both[1] as number[]);
        // Nothing is graded, so with the line in the middle the picture is still the render's.
        await page.shot(shot);
        if (shots) await page.shot(join(shots, "colour-frame-wipe.png"));
        const wiped = small(["-i", shot], `crop=${w}:${h}:${x}:${y}`);
        // The line and its handle are over the middle of it.
        expect(compared("colour frame: before and after vs render", wiped, rendered)).toBeLessThan(
          20,
        );

        // At a new moment the frame as shot comes with the graded one, never before it.
        await page.eval(`(() => {
          window.pairs = [];
          const note = () => {
            const b = document.querySelector('[data-wipe] img[data-graded="before"]');
            if (b) window.pairs.push(new URL(b.src).searchParams.get("t") + document.querySelector("[data-graded-at]").textContent);
          };
          new MutationObserver(note).observe(document.body, { subtree: true, childList: true, characterData: true, attributeFilter: ["src"] });
          note();
        })()`);
        await stillOf(page, 2);
        expect(await page.eval<string[]>("[...new Set(window.pairs)]")).toEqual([
          "1 · 0:01.0",
          "2 · 0:02.0",
        ]);
      } finally {
        await chrome.close();
        await server.stop();
      }
    }, 240_000);
  },
);
