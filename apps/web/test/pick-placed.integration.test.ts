import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPage, launch, removeDir } from "./browser.ts";

/**
 * Picking a placed, enlarged text in the picture (#455), in the pinned
 * headless Chrome on the real server with the scripted agent, so the text's
 * `x` and `size` come from the project file as they do for a person. With
 * MOCKINGBIRD_SHOTS set to a folder, it saves the text selected.
 */

const root = mkdtempSync(join(tmpdir(), "web-placed-"));
afterAll(() => removeDir(root));

/** The side panel and the dock, whose timeline this is. */
const PANEL = `document.querySelector('#review-panel')?.parentElement`;
const TITLE = `${PANEL}.querySelector('[data-mark="text"]')`;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("a placed text (integration)", () => {
  test("is picked by a click on its letters, and not by one in the empty middle", async () => {
    process.env.MOCKINGBIRD_PROJECTS = join(root, "projects");
    const { startServer } = await import("../../daemon/src/workspace/server.ts");
    const { scripted } = await import("../../../packages/agents/src/index.ts");
    const { edit } = await import("../../../packages/timeline/src/index.ts");
    const home = join(root, "home");
    const server = await startServer({
      home,
      agents: [scripted()],
      page: buildPage(),
      draft: () => ({ done: Promise.resolve(), stop() {} }),
    });
    try {
      const chrome = await launch();
      try {
        const page = await chrome.open("about:blank");
        await page.view({ width: 1440, height: 900 });
        await page.goto(server.url);
        await page.until(`document.documentElement.dataset.ready === "true"`);
        await page.click("New project");
        await page.type('[role="dialog"] input', "Placed film");
        await page.click("Create", '[role="dialog"] button');
        await page.until(`document.body.innerText.includes("Nothing is on the timeline yet.")`);

        // A cut with a title near the left at three times the size, and a render of it to click on.
        const footage = join(root, "projects", "Placed film", "footage");
        mkdirSync(footage, { recursive: true });
        const clip = join(footage, "plain.mp4");
        const made = Bun.spawnSync([
          ...["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=gray:s=640x360:d=5"],
          ...["-pix_fmt", "yuv420p", clip],
        ]);
        expect(made.exitCode).toBe(0);
        const threads = join(home, "threads");
        const [found] = new Bun.Glob("**/videos/*/project.json").scanSync(threads);
        const file = join(threads, found ?? "");
        edit(file, [
          { op: "add", type: "clip", path: "../../footage/plain.mp4", from: 0, to: 5 },
          { op: "add", type: "text", text: "Hi!", from: 0, to: 5, x: 0.1, y: 0.4, size: 3 },
        ]);
        const draft = join(file, "..", "draft.mp4");
        await Bun.write(draft, Bun.file(clip));
        // Made after the edit, as a render is: a copy keeps the footage's older time (#569).
        utimesSync(draft, new Date(), new Date());
        await page.eval("window.old = true; location.reload()");
        await page.until(`!window.old && ${PANEL}?.querySelector('[data-mark="text"]')`);

        const picture = await page.eval<{ x: number; y: number; w: number; h: number }>(`(() => {
          const r = ${PANEL}.querySelector("[data-picture]").getBoundingClientRect();
          return { x: r.left, y: r.top, w: r.width, h: r.height };
        })()`);
        const click = async (x: number, y: number) => {
          const at = [picture.x + x * picture.w, picture.y + y * picture.h] as const;
          await page.mouse("move", ...at);
          await page.mouse("down", ...at);
          await page.mouse("up", ...at);
        };
        const pressed = () => page.eval<string>(`${TITLE}.getAttribute("aria-pressed")`);

        // The middle of the picture, where a centred text's area was, has no letters.
        await click(0.5, 0.4);
        await Bun.sleep(300);
        expect(await pressed()).toBe("false");
        // The letters, at the left edge.
        await click(0.03, 0.4);
        await page.until(`${TITLE}.getAttribute("aria-pressed") === "true"`);
        await page.until(`${PANEL}.querySelector('section[aria-label="Text: Hi!"]')`);
        const shots = process.env.MOCKINGBIRD_SHOTS;
        if (shots) {
          mkdirSync(shots, { recursive: true });
          await page.shot(join(shots, "pick-placed.png"));
        }
      } finally {
        await chrome.close();
      }
    } finally {
      await server.stop();
    }
  }, 60_000);
});
