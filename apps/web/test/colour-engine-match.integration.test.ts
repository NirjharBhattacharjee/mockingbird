import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { Script } from "../../../packages/agents/src/index.ts";
import { edit } from "../../../packages/timeline/src/index.ts";
import { buildPage, launch } from "./browser.ts";

/**
 * The Colour tab's match on the real workspace server and engine (#566), with a synthetic
 * clip and a synthetic reference picture: the file dropped on the tab is stored in the
 * project's `references/`, the matched grade is shown from the engine's still route (its LUT
 * from the library), Keep saves it as one version, and a full render's frame is that still
 * within the 2 in 255 docs/COLOUR.md sets. The engine's `matchFiles` (#561) is stood in for by
 * one that returns a grade with a LUT it saves to the library, so this runs without it. With
 * MOCKINGBIRD_SHOTS set to a folder, it saves a still of each step.
 */

const root = mkdtempSync(join(tmpdir(), "web-colour-match-"));
const home = join(root, "home");
const saved = { home: process.env.MOCKINGBIRD_HOME, projects: process.env.MOCKINGBIRD_PROJECTS };

const ffmpeg = (...args: string[]) => {
  const made = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
  if (made.exitCode !== 0) throw new Error(made.stderr.toString());
  return made.stdout;
};
const rgb = (input: string[], t: number) =>
  ffmpeg(
    ...["-ss", String(t)],
    ...input,
    ...["-frames:v", "1", "-vf", "scale=640:360", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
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
  if (turn.text === "Add the clip") {
    const footage = join(root, "projects", "Match footage", "footage");
    mkdirSync(footage, { recursive: true });
    ffmpeg(
      ...["-f", "lavfi", "-i", "smptehdbars=size=1920x1080:rate=30:duration=4"],
      ...["-vf", "format=yuv420p", join(footage, "bars.mp4")],
    );
    edit(projectFile(), [
      { op: "add", type: "clip", path: "../../footage/bars.mp4", from: 0, to: 4 },
    ]);
  }
  yield { type: "text", id: "t1", delta: `Done: ${turn.text}` };
};

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "the colour tab's match on the engine",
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
      rmSync(root, { recursive: true, force: true });
    });

    test("drop a reference, match, keep, and the still is the render", async () => {
      const { startServer } = await import("../../daemon/src/workspace/server.ts");
      const { colourEngine } = await import("../../daemon/src/workspace/colour.ts");
      const { scripted } = await import("../../../packages/agents/src/index.ts");
      const asked: unknown[] = [];
      colourEngine.match = async (r) => {
        asked.push(r);
        // A LUT in the library, as a real match saves one, and settings round it.
        mkdirSync(join(home, "luts"), { recursive: true });
        copyFileSync(
          join(import.meta.dir, "../../../plugin/skills/color-grade/luts/teal-orange.cube"),
          join(home, "luts", "match-0123456789ab.cube"),
        );
        const s = r.options?.strength ?? 1;
        return {
          grade: {
            temperature: 20,
            contrast: 1.15,
            saturation: 1.1,
            lut: "match-0123456789ab",
            lutMix: 0.7 * s,
          },
          residual: { mean: 1, p95: 2, max: 3 },
          confidence: { skin: 0.8, blacks: 0.9 },
          checks: { monotone: true, folds: 0, maxSlope: 2, maxShift: 0.1 },
          notes: [],
          before: { sw: 9 },
          after: { sw: 3 },
        } as never;
      };
      // A warm picture to drop: a gradient from deep orange to dark teal, made by ffmpeg.
      const ref = join(root, "warm.png");
      ffmpeg(
        ...[
          "-f",
          "lavfi",
          "-i",
          "gradients=s=640x360:c0=0xe0701a:c1=0x0f3a46:x0=0:y0=0:x1=640:y1=360:d=1",
        ],
        ...["-frames:v", "1", ref],
      );
      const bytes = readFileSync(ref).toString("base64");

      const server = await startServer({ home, agents: [scripted(script)], page: buildPage() });
      const shots = process.env.MOCKINGBIRD_SHOTS;
      if (shots) mkdirSync(shots, { recursive: true });
      const chrome = await launch();
      try {
        const page = await chrome.open("about:blank");
        await page.view({ width: 1600, height: 1000, dark: true });
        await page.goto(server.url);
        const shot = (name: string) => (shots ? page.shot(join(shots, name)) : undefined);
        await page.until(`document.documentElement.dataset.ready === "true"`);
        await page.click("New project");
        await page.type('[role="dialog"] input', "Match footage");
        await page.click("Create", '[role="dialog"] button');
        await page.until(`document.querySelector("#message")`);
        await page.type("#message", "Add the clip");
        await page.click("Send");
        await page.until(`document.body.innerText.includes("Done: Add the clip")`, 30_000);
        await page.eval(
          `document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, altKey: true, key: "3", code: "Digit3" }))`,
        );
        await page.until(`document.querySelector('img[data-graded="after"]')`, 20_000);
        await shot("match-1-before.png");

        // The file dropped on the tab, as a person's drop sends it.
        await page.eval(`(() => {
        const raw = atob(${JSON.stringify(bytes)});
        const data = Uint8Array.from(raw, (c) => c.charCodeAt(0));
        const dt = new DataTransfer();
        dt.items.add(new File([data], "warm.png", { type: "image/png" }));
        const target = document.querySelector("#dock-panel h3").parentElement;
        for (const kind of ["dragover", "drop"]) {
          target.dispatchEvent(new DragEvent(kind, { bubbles: true, cancelable: true, dataTransfer: dt }));
        }
      })()`);
        await page.until(
          `document.querySelector('[aria-pressed="true"][aria-label="Reference warm.png"]')`,
          20_000,
        );
        // The engine's picture of the reference has come.
        await page.until(
          `(() => { const i = document.querySelector('[aria-label="Reference warm.png"] img'); return i && i.complete && i.naturalWidth > 0; })()`,
          20_000,
        );
        const kept = readdirSync(join(root, "projects", "Match footage", "references"));
        expect(kept).toEqual(["warm.png"]);
        await shot("match-2-dropped.png");

        await page.click("Match", "#dock-panel section[aria-label=Match] button");
        await page.until(`document.querySelector('[aria-label="What the match found"]')`, 20_000);
        expect(asked.length).toBe(1);
        await page.until(`document.querySelector('img[data-wipe-side="after"]')`, 20_000);
        await Bun.sleep(1500);
        await shot("match-3-matched.png");

        await page.click("Keep", "#dock-panel button");
        await page.until(`document.querySelector('[aria-label="Clip 1, bars, graded"]')`, 20_000);
        const effects = JSON.parse(readFileSync(projectFile(), "utf8")).clips[0].effects;
        expect(effects).toEqual([
          {
            name: "grade",
            temperature: 20,
            contrast: 1.15,
            saturation: 1.1,
            lut: "match-0123456789ab",
            lutMix: 0.7,
          },
        ]);
        await page.until(`!document.querySelector("#dock-panel [role=status]")`, 20_000);
        await shot("match-4-kept.png");

        await page.until(`document.querySelector("video")?.readyState >= 1`, 60_000);
        await page.eval(`document.querySelector("video").currentTime = 2`);
        await page.until(`document.querySelector("[data-graded-at]")?.textContent === " · 0:02.0"`);
        await page.until(`document.querySelector('img[data-graded="after"]')`);
        await Bun.sleep(1000);
        const shown = await page.eval<string>(`(() => {
        const img = document.querySelector('img[data-graded="after"]');
        const c = document.createElement("canvas");
        c.width = 640;
        c.height = 360;
        const x = c.getContext("2d");
        x.drawImage(img, 0, 0, 640, 360);
        const d = x.getImageData(0, 0, 640, 360).data;
        let s = "";
        for (let i = 0; i < d.length; i += 4) s += String.fromCharCode(d[i], d[i + 1], d[i + 2]);
        return btoa(s);
      })()`);
        await page.click("Render the full video", "button:not(:disabled)");
        const dir = join(projectFile(), "..");
        const final = () => readdirSync(dir).find((f) => /-render-\d+\.mp4$/.test(f));
        for (let i = 0; i < 240 && !final(); i++) await Bun.sleep(500);
        await page.until(`!document.querySelector('[role="progressbar"]')`, 120_000);
        const render = join(dir, final() as string);
        const diff = meanDiff(rgb(["-i", render], 2), Buffer.from(shown, "base64"));
        console.log(
          `colour match: page still vs full render mean difference ${diff.toFixed(2)} in 255`,
        );
        expect(diff).toBeLessThanOrEqual(2);
        if (shots)
          ffmpeg(
            "-i",
            render,
            "-ss",
            "2",
            "-frames:v",
            "1",
            join(shots, "match-5-render-frame.png"),
          );
      } finally {
        await chrome.close();
        await server.stop();
      }
    }, 300_000);
  },
);
