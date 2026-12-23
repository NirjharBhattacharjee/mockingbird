import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { allText, buildPage, launch, removeDir, versionsIn } from "./browser.ts";
import { PANEL } from "./hand-page.ts";
import { ffmpeg } from "./pixels.ts";

/**
 * The player shows the newest preview each time one is made (#859). Drafts take
 * turns with two names and Chrome keeps the media it loaded for an address, so
 * the third is the first that could show an old one. On the real server; a draft
 * is a plain clip as long as the edit.
 */

const root = mkdtempSync(join(tmpdir(), "web-previews-"));
const projects = process.env.MOCKINGBIRD_PROJECTS;
afterAll(() => {
  if (projects === undefined) delete process.env.MOCKINGBIRD_PROJECTS;
  else process.env.MOCKINGBIRD_PROJECTS = projects;
  removeDir(root);
});

const clip = (path: string, seconds: number) =>
  ffmpeg(
    ...["-f", "lavfi", "-i", `testsrc=duration=${seconds}:size=320x180:rate=25`],
    ...["-pix_fmt", "yuv420p", path],
  );

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("each new preview (integration)", () => {
  test("plays in place of the one before, on a page left open", async () => {
    process.env.MOCKINGBIRD_PROJECTS = join(root, "projects");
    const { startServer } = await import("../../daemon/src/workspace/server.ts");
    const { scripted } = await import("../../../packages/agents/src/index.ts");
    const { edit } = await import("../../../packages/timeline/src/index.ts");
    const made: string[] = [];
    const server = await startServer({
      home: join(root, "home"),
      agents: [scripted()],
      page: buildPage(),
      // Named as `render` names a draft: the first number that's free.
      draft: ({ file }) => {
        let n = 1;
        while (existsSync(join(dirname(file), `project-draft-${n}.mp4`))) n++;
        const name = `project-draft-${n}.mp4`;
        clip(join(dirname(file), name), JSON.parse(readFileSync(file, "utf8")).clips[0].to);
        made.push(name);
        return { done: Promise.resolve(), stop() {} };
      },
    });
    try {
      const chrome = await launch();
      try {
        const page = await chrome.open("about:blank");
        await page.view({ width: 1440, height: 900 });
        await page.goto(server.url);
        await page.until(`document.documentElement.dataset.ready === "true"`);
        await page.click("New project");
        await page.type('[role="dialog"] input', "Previews");
        await page.click("Create", '[role="dialog"] button');
        await page.until(
          `${allText("document.body")}.includes("No versions yet") || ${versionsIn(PANEL)}`,
        );
        const threads = join(root, "home", "threads");
        const [rel] = new Bun.Glob("**/videos/*/project.json").scanSync(threads);
        const file = join(threads, rel ?? "");
        clip(join(dirname(file), "a.mp4"), 8);
        edit(file, [{ op: "add", type: "clip", path: "a.mp4", from: 0, to: 8 }]);

        const shown: number[] = [];
        for (const to of [7, 6, 5, 4]) {
          // A change by hand, as the page sends it: the server makes a preview of it.
          const status = await page.eval<number>(`(async () => {
            const s = await (await fetch("/api/state")).json();
            const path = "/api/threads/" + s.projects[0].threads[0].id;
            const { timelines } = await (await fetch(path + "/video")).json();
            window.was = ${PANEL}.querySelector("video");
            const res = await fetch(path + "/edit", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ video: timelines[0].name, ops: [{ op: "trim", id: "c1", to: ${to} }] }),
            });
            return res.status;
          })()`);
          expect(status).toBe(200);
          // The new preview has a player of its own, which has read the length of what it plays.
          const player = `${PANEL}.querySelector("video")`;
          await page.until(`${player} && ${player} !== window.was && ${player}.readyState >= 1`);
          shown.push(await page.eval<number>(`Math.round(${player}.duration)`));
        }
        expect(shown).toEqual([7, 6, 5, 4]);
        // The names did take turns, which is what makes this a test of the address.
        expect(new Set(made).size).toBeLessThan(made.length);
      } finally {
        await chrome.close();
      }
    } finally {
      await server.stop();
    }
  }, 60_000);
});
