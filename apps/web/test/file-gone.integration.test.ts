import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { Script } from "../../../packages/agents/src/index.ts";
import { edit } from "../../../packages/timeline/src/index.ts";
import { buildPage, dockShows, GIT_WORDS, launch, move, removeDir, sideShows } from "./browser.ts";
import { history, shot } from "./hand-page.ts";
import { ffmpeg } from "./pixels.ts";

/**
 * A clip's file moved out of the project, then its whole folder moved (#909, #950), on the real
 * server and engine: the timeline, Render, the Colour tab and Review each say what's gone with no
 * reload, and stop once it's back. With MOCKINGBIRD_SHOTS set to a folder, it saves a still of each.
 */

const root = mkdtempSync(join(tmpdir(), "web-file-gone-"));
const home = join(root, "home");
const project = join(root, "projects", "Harbour");
const footage = join(project, "footage");
const saved = { home: process.env.MOCKINGBIRD_HOME, projects: process.env.MOCKINGBIRD_PROJECTS };

/** The agent: "Add the clips" puts one clip on the timeline twice and a sound-only one after it. */
const script: Script = function* (turn) {
  if (turn.text === "Add the clips") {
    mkdirSync(footage, { recursive: true });
    ffmpeg(
      ...["-f", "lavfi", "-i", "smptehdbars=size=640x360:rate=30:duration=4"],
      ...["-pix_fmt", "yuv420p", join(footage, "clip-a.mp4")],
    );
    ffmpeg("-f", "lavfi", "-i", "sine=duration=2", join(footage, "voice.m4a"));
    const [file] = new Bun.Glob("**/videos/*/project.json").scanSync(join(home, "threads"));
    const clip = { op: "add", type: "clip", path: "../../footage/clip-a.mp4" };
    edit(join(home, "threads", file ?? ""), [
      { ...clip, from: 0, to: 2 },
      { ...clip, from: 2, to: 4 },
      { ...clip, path: "../../footage/voice.m4a", from: 0, to: 2 },
    ]);
  }
  yield { type: "tool", id: "u1", name: "edit", state: "running", input: { ops: [] } };
  yield { type: "tool", id: "u1", name: "edit", state: "done", output: "3 clips, 6.0s" };
  yield { type: "text", id: "t1", delta: `Done: ${turn.text}` };
};

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("a file or a folder gone", () => {
  beforeAll(() => {
    // The engine's processes read these too: nothing goes near the real ~/.mockingbird.
    mkdirSync(home, { recursive: true });
    const real = saved.home ?? join(homedir(), ".mockingbird");
    if (existsSync(join(real, "bin"))) symlinkSync(join(real, "bin"), join(home, "bin"));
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

  test("each place names it without a reload, and stops once it's back", async () => {
    const { startServer } = await import("../../daemon/src/workspace/server.ts");
    const { scripted } = await import("../../../packages/agents/src/index.ts");
    const server = await startServer({ home, agents: [scripted(script)], page: buildPage() });
    const chrome = await launch();
    try {
      const page = await chrome.open("about:blank");
      page.expectError(/^(404|410) from .*\/still\?/);
      page.expectError(/^409 from .*\/render$/);
      await page.view({ width: 1600, height: 1000, dark: true });
      await page.goto(server.url);
      await page.until(`document.documentElement.dataset.ready === "true"`);
      await page.click("New project");
      await page.type('[role="dialog"] input', "Harbour");
      await page.click("Create", '[role="dialog"] button');
      await page.until(`document.querySelector("#message")`);
      await page.type("#message", "Add the clips");
      await page.click("Send");
      await page.until(`document.body.innerText.includes("Done: Add the clips")`, 30_000);
      const alerts = (at: string) =>
        page.eval<string[]>(
          `[...document.querySelectorAll('${at} [role="alert"]')].map((a) => a.innerText)`,
        );
      const back = () => page.eval(`window.dispatchEvent(new Event("focus"))`);
      // On a grading page, which says "Clip 1," first.
      const clip = (name: string) =>
        `document.querySelector('#dock [data-row="Clips"] button[aria-label*="${name}"]')`;
      const PANEL = `[...document.querySelectorAll('#review-panel [role="alert"]')]`;
      await dockShows(page, "Colour");
      await page.until(`document.querySelector('img[data-graded="after"]')`, 20_000);
      await page.eval("window.same = true");

      // Moved away in the Finder, and back to the page.
      const file = join(footage, "clip-a.mp4");
      await move(file, join(root, "clip-a.mp4"));
      await back();
      await page.until(`document.querySelector("[data-gone]")`);
      expect(await alerts("#review-panel")).toEqual([
        "clip-a.mp4 can't be found. It may have been moved, renamed or deleted. Put it back where it was to use it again.",
      ]);
      expect(await page.eval<string>(`${clip("clip-a")}.getAttribute("aria-label")`)).toContain(
        "its file can't be found",
      );
      await page.until(`document.querySelector('#dock-panel [role="alert"]')`);
      expect(await alerts("#dock-panel")).toEqual([
        "clip-a.mp4 can't be found. Put it back where it was to grade this clip.",
      ]);

      await page.click("Render a preview", "button:not(:disabled)");
      const RENDER = `${PANEL}.some((a) => a.innerText.startsWith("The preview couldn't be made. clip-a.mp4 can't be found."))`;
      await page.until(RENDER, 30_000);
      await shot(page, "file-gone");

      // The other file goes and the first comes back: the player names the one that's gone now.
      const voice = join(footage, "voice.m4a");
      await move(voice, join(root, "voice.m4a"));
      await move(join(root, "clip-a.mp4"), file);
      await back();
      await page.until(
        `${PANEL}.some((a) => a.innerText.startsWith("The preview couldn't be made. voice.m4a can't be found."))`,
      );
      expect(await page.eval<boolean>(RENDER)).toBe(false);

      // Put back, all three stop saying so.
      await move(join(root, "voice.m4a"), voice);
      await back();
      await page.until(`!document.querySelector("[data-gone]") && !(${RENDER})`);
      await page.until(`!document.querySelector('#dock-panel [role="alert"]')`, 20_000);

      // A clip that's only sound still says it has no picture.
      await page.eval(`${clip("voice")}.click()`);
      await page.until(`document.querySelector('#dock-panel [role="alert"]')`, 20_000);
      expect(await alerts("#dock-panel")).toEqual([
        "This clip has no picture to show a grade on, so there is nothing to see here.",
      ]);

      // The folder moved with the page none the wiser, and Render refused for it: said until it's back.
      const refused = `${PANEL}.some((a) => a.innerText.startsWith("This project's folder can't be found. If it was moved"))`;
      await move(project, `${project} moved`);
      await page.click("Render a preview", "button:not(:disabled)");
      await page.until(refused);
      await page.until(`document.querySelector("[data-gone]")`);
      expect(await page.eval<boolean>(refused)).toBe(true);
      await move(`${project} moved`, project);
      await back();
      await page.until(`!document.querySelector("[data-gone]") && !(${refused})`);

      // The whole folder moved: Review doesn't say there never was a version.
      await sideShows(page, "Changes");
      await history(page);
      await page.until(`/[1-9] versions?/.test(document.querySelector("#review-panel").innerText)`);
      await move(project, `${project} moved`);
      await back();
      const review = () => page.eval<string>(`document.querySelector("#review-panel").innerText`);
      await page.until(
        `document.querySelector("#review-panel").innerText.includes("This project's folder can't be found.")`,
      );
      expect(await review()).not.toMatch(/0 versions|No versions yet/);
      expect(await review()).not.toMatch(GIT_WORDS);
      await shot(page, "folder-gone");
      await move(`${project} moved`, project);
      await back();
      await page.until(`/[1-9] versions?/.test(document.querySelector("#review-panel").innerText)`);
      expect(await page.eval<boolean>("window.same")).toBe(true); // never reloaded
    } finally {
      await chrome.close();
      await server.stop();
    }
  }, 120_000);
});
