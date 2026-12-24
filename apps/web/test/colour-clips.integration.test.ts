import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { Script } from "../../../packages/agents/src/index.ts";
import { edit } from "../../../packages/timeline/src/index.ts";
import { buildPage, dockShows, launch, removeDir } from "./browser.ts";
import { ffmpeg } from "./pixels.ts";

/**
 * Picking a clip in Colour's strip picks that clip (#860), on the real server and a rendered
 * preview: the player reads a clip's start back a microsecond early.
 */

const root = mkdtempSync(join(tmpdir(), "web-clips-"));
const home = join(root, "home");
const saved = { home: process.env.MOCKINGBIRD_HOME, projects: process.env.MOCKINGBIRD_PROJECTS };

/** The agent puts four clips on the timeline, the last coming in over a 1 s fade. */
const script: Script = function* (turn) {
  const footage = join(root, "projects", "Cuts", "footage");
  mkdirSync(footage, { recursive: true });
  ffmpeg(
    ...["-f", "lavfi", "-i", "testsrc=size=640x360:rate=30:duration=4"],
    ...["-pix_fmt", "yuv420p", join(footage, "a.mp4")],
  );
  const [f] = new Bun.Glob("**/videos/*/project.json").scanSync(join(home, "threads"));
  const add = { op: "add", type: "clip", path: "../../footage/a.mp4", from: 0 } as const;
  edit(join(home, "threads", f ?? ""), [
    { ...add, to: 3.24 },
    { ...add, to: 4, speed: 1.2 },
    { ...add, to: 2.1 },
    { ...add, to: 3, transition: { type: "fade", duration: 1 } },
  ]);
  yield { type: "text", id: "t1", delta: `Done: ${turn.text}` };
};

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("picking a clip in Colour", () => {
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
    return removeDir(root);
  });

  test("the clip clicked stays picked, and so does the last at the video's end", async () => {
    const { startServer } = await import("../../daemon/src/workspace/server.ts");
    const { scripted } = await import("../../../packages/agents/src/index.ts");
    const server = await startServer({ home, agents: [scripted(script)], page: buildPage() });
    const chrome = await launch();
    try {
      const page = await chrome.open("about:blank");
      await page.view({ width: 1600, height: 1000 });
      await page.goto(server.url);
      await page.until(`document.documentElement.dataset.ready === "true"`);
      await page.click("New project");
      await page.type('[role="dialog"] input', "Cuts");
      await page.click("Create", '[role="dialog"] button');
      await page.until(`document.querySelector("#message")`);
      await page.type("#message", "Add the clips");
      await page.click("Send");
      await page.until(`document.body.innerText.includes("Done: Add the clips")`, 30_000);
      await dockShows(page, "Colour");
      await page.click("Render the full video", "button:not(:disabled)");
      await page.until(`document.querySelector("video")?.duration > 8`, 60_000);
      await page.until(`!document.querySelector('[role="progressbar"]')`, 60_000);

      const strip = `[...document.querySelectorAll('#dock-panel [aria-label="Clips"] button')]`;
      /** The number of the clip marked as picked, once the player has said where it is. */
      const picked = async () => {
        await page.until(`!document.querySelector("video").seeking`);
        await Bun.sleep(300);
        return page.eval<number>(
          `${strip}.findIndex((b) => b.getAttribute("aria-current") === "true") + 1`,
        );
      };
      for (const n of [1, 2, 3, 4, 3, 2, 1, 4]) {
        await page.eval(`${strip}[${n - 1}].click()`);
        expect({ clicked: n, picked: await picked() }).toEqual({ clicked: n, picked: n });
      }
      await page.eval(`{ const v = document.querySelector("video"); v.currentTime = v.duration; }`);
      expect(await picked()).toBe(4);
    } finally {
      await chrome.close();
      await server.stop();
    }
  }, 120_000);
});
