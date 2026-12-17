import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { Script } from "../../../packages/agents/src/index.ts";
import { edit } from "../../../packages/timeline/src/index.ts";
import { buildPage, launch, type Page, SETTLED, saveGrade } from "./browser.ts";

/**
 * The Colour tab on the real workspace server and engine (#552), with a
 * synthetic S-Log3 clip: the input, a look and a wheel each saved and back
 * in `Bar.grade` after a reload, the still of the moment under the playhead,
 * a full render whose frame is the still within the 2 in 255 docs/COLOUR.md
 * sets, and a grade the agent writes with `edit` showing when its turn ends.
 * With MOCKINGBIRD_SHOTS set to a folder, it saves a still of each step.
 */

const root = mkdtempSync(join(tmpdir(), "web-colour-"));
const home = join(root, "home");
const saved = { home: process.env.MOCKINGBIRD_HOME, projects: process.env.MOCKINGBIRD_PROJECTS };

const ffmpeg = (...args: string[]) => {
  const made = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
  if (made.exitCode !== 0) throw new Error(made.stderr.toString());
  return made.stdout;
};
/** One frame as 640×360 RGB bytes: of a video at `t`, or of a picture. */
const rgb = (input: string[], t?: number) =>
  ffmpeg(
    ...(t === undefined ? [] : ["-ss", String(t)]),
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
const gradeSaved = async () =>
  (await Bun.file(projectFile()).json()).clips[0].effects?.find(
    (e: { name: string }) => e.name === "grade",
  );

/** The agent: "Add the clip" puts a 4 s log clip on the timeline, "Grade it" grades it with `edit`. */
const script: Script = function* (turn) {
  if (turn.text === "Add the clip") {
    const footage = join(root, "projects", "Log footage", "footage");
    mkdirSync(footage, { recursive: true });
    // Colour bars with the contrast taken out: flat like S-Log3, and still, so any frame will do.
    ffmpeg(
      ...["-f", "lavfi", "-i", "smptehdbars=size=1920x1080:rate=30:duration=4"],
      ...["-vf", "eq=contrast=0.55:brightness=0.12,format=yuv420p", join(footage, "log.mp4")],
    );
    edit(projectFile(), [
      { op: "add", type: "clip", path: "../../footage/log.mp4", from: 0, to: 4 },
    ]);
  }
  if (turn.text === "Grade it") {
    const grade = { name: "grade", input: "slog3", look: "teal-orange", saturation: 1.3 };
    edit(projectFile(), [{ op: "set", id: "c1", effects: [grade] }]);
  }
  yield { type: "tool", id: "u1", name: "edit", state: "running", input: { ops: [] } };
  yield { type: "tool", id: "u1", name: "edit", state: "done", output: "1 clip, 4.0s" };
  yield { type: "text", id: "t1", delta: `Done: ${turn.text}` };
};

const centre = (page: Page, selector: string) =>
  page.eval<{ x: number; y: number }>(`(() => {
    const b = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  })()`);
const IDLE = SETTLED;
const BADGE = `document.querySelector("[data-graded-at]")?.textContent`;
/** The look picked, by its button's title. */
const look = (name: string) =>
  `document.querySelector('#dock-panel [role="toolbar"][aria-label="Look"] [aria-pressed="true"]')?.title.startsWith(${JSON.stringify(name)})`;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the colour tab on the engine", () => {
  beforeAll(() => {
    // The engine's processes read these too: nothing goes near the real ~/.mockingbird.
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

  test("grade a log clip, reload, render, and see the agent's grade", async () => {
    const { startServer } = await import("../../daemon/src/workspace/server.ts");
    const { scripted } = await import("../../../packages/agents/src/index.ts");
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
      await page.type('[role="dialog"] input', "Log footage");
      await page.click("Create", '[role="dialog"] button');
      await page.until(`document.querySelector("#message")`);
      await page.type("#message", "Add the clip");
      await page.click("Send");
      await page.until(`document.body.innerText.includes("Done: Add the clip")`, 30_000);

      // Alt+3 opens the dock on Colour. Nothing is rendered yet: the engine's still is the picture.
      await page.eval(
        `document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, altKey: true, key: "3", code: "Digit3" }))`,
      );
      await page.until(`document.querySelector('img[data-graded="after"]')`, 20_000);
      expect(await page.eval<string>(BADGE)).toBe(" · 0:00.0");
      await shot("colour-engine-1-before.png");

      await page.click("S-Log3", "#dock-panel button");
      await saveGrade(page);
      await page.until(`document.querySelector('[aria-label="Clip 1, log, graded"]')`, 20_000);
      expect(await gradeSaved()).toEqual({ name: "grade", input: "slog3" });
      await page.until(IDLE);
      await shot("colour-engine-2-input.png");

      await page.click("Warm film", "#dock-panel button");
      await page.until(look("Warm film"));
      await saveGrade(page);
      await page.until(IDLE, 20_000);
      expect(await gradeSaved()).toEqual({ name: "grade", input: "slog3", look: "warm-film" });
      await shot("colour-engine-3-look.png");

      // The gain wheel dragged towards red, then saved.
      await page.click("Wheels", '#dock-panel [role="tab"]');
      await page.until(`document.querySelector('[data-wheel="gain"]')`);
      const at = await centre(page, '[data-wheel="gain"]');
      await page.mouse("move", at.x, at.y);
      await page.mouse("down", at.x, at.y);
      for (const dx of [10, 20, 30, 40]) await page.mouse("move", at.x + dx, at.y);
      await page.mouse("up", at.x + 40, at.y);
      await saveGrade(page);
      await page.until(IDLE, 20_000);
      await page.until(`!!document.querySelector('[aria-label="Gain red"]')`);
      const wheel = await gradeSaved();
      expect(wheel.gainR).toBeGreaterThan(1);
      expect(wheel.look).toBe("warm-film");
      await shot("colour-engine-4-wheel.png");

      // After a reload the grade comes back in `Bar.grade`, from the engine's project file.
      await page.eval("window.old = true; location.reload()");
      await page.until(`!window.old && document.querySelector("#dock-panel [role=tab]")`, 20_000);
      await page.click("Wheels", '#dock-panel [role="tab"]');
      await page.until(`document.querySelector('[aria-label="Gain red"]')`);
      await page.until(
        `document.querySelector('[aria-label="Gain red"]').value === "${wheel.gainR}"`,
      );
      const thumb = await page.eval<string>(
        `document.querySelector("#dock-panel [aria-label='Clips'] img").getAttribute("src")`,
      );
      const thread = decodeURIComponent((thumb.match(/\/api\/threads\/([^/]+)\//) ?? [])[1] ?? "");
      const bar = await page.eval<Record<string, unknown>>(`(async () => {
        const v = await (await fetch("/api/threads/${encodeURIComponent(thread)}/video")).json();
        return v.timelines[0].clips[0].grade;
      })()`);
      expect(bar).toMatchObject({ input: "slog3", look: "warm-film", gainR: wheel.gainR });

      // The frame under the playhead: two seconds in, paused.
      await page.until(`document.querySelector("video")?.readyState >= 1`, 60_000);
      await page.eval(`document.querySelector("video").currentTime = 2`);
      await page.until(`${BADGE} === " · 0:02.0"`);
      await page.until(`document.querySelector('img[data-graded="after"]')`);
      await Bun.sleep(500);

      // A full render: its frame two seconds in is the still the page shows.
      // What the page shows, read off the picture itself at 640×360, as RGB.
      // Decoded first: a picture still loading draws nothing, which reads as black, and a broken
      // one rejects here rather than turning up as a difference in the frame.
      const shown = await page.eval<string>(`(async () => {
        const img = document.querySelector('img[data-graded="after"]');
        await img.decode();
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
      const [rendered, still] = [rgb(["-i", render], 2), Buffer.from(shown, "base64")];
      const diff = meanDiff(rendered, still);
      // Each side's own level too, so a difference as big as the picture says which side was black.
      const level = (b: Buffer) => meanDiff(b, Buffer.alloc(b.length)).toFixed(1);
      console.log(
        `colour: page still vs full render mean difference ${diff.toFixed(2)} in 255 (levels ${level(still)}, ${level(rendered)})`,
      );
      expect(diff).toBeLessThanOrEqual(2);
      await shot("colour-engine-5-render.png");

      // The agent grades it with `edit`: the tab shows that grade when the turn ends.
      await page.type("#message", "Grade it");
      await page.click("Send");
      await page.until(`document.body.innerText.includes("Done: Grade it")`, 30_000);
      await page.click("Basic", '#dock-panel [role="tab"]');
      await page.until(look("Teal & orange"), 20_000);
      await page.until(
        `document.querySelector('[role="slider"][aria-label="Saturation"]').getAttribute("aria-valuenow") === "1.3"`,
      );
      await shot("colour-engine-6-agent.png");
    } finally {
      await chrome.close();
      await server.stop();
    }
  }, 240_000);
});
