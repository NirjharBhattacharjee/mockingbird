import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { Script } from "../../../packages/agents/src/index.ts";
import { edit } from "../../../packages/timeline/src/index.ts";
import { buildPage, dockShows, launch, type Page, removeDir, rendered } from "./browser.ts";
import { ffmpeg, meanDiff, read, STILL, stillOf } from "./pixels.ts";

/**
 * Going back to a moment or a grade while another's still is still being made (#816), against
 * the real engine with its still requests held 1.5 s: the player ends on the one the playhead and
 * the grade ask for, not on the one that arrived last.
 */

const root = mkdtempSync(join(tmpdir(), "web-colour-still-return-"));
const home = join(root, "home");
const saved = { home: process.env.MOCKINGBIRD_HOME, projects: process.env.MOCKINGBIRD_PROJECTS };

const projectFile = () => {
  const [f] = new Bun.Glob("**/videos/*/project.json").scanSync(join(home, "threads"));
  if (!f) throw new Error("the thread has no project file");
  return join(home, "threads", f);
};

const script: Script = function* (turn) {
  const footage = join(root, "projects", "Return", "footage");
  mkdirSync(footage, { recursive: true });
  ffmpeg(
    ...["-f", "lavfi", "-i", "smptehdbars=size=640x360:rate=30:duration=3"],
    ...["-vf", "format=yuv420p", join(footage, "bars.mp4")],
  );
  edit(projectFile(), [
    { op: "add", type: "clip", path: "../../footage/bars.mp4", from: 0, to: 3 },
  ]);
  edit(projectFile(), [{ op: "set", id: "c1", effects: [{ name: "grade", look: "teal-orange" }] }]);
  yield { type: "text", id: "t1", delta: `Done: ${turn.text}` };
};

const BADGE = `document.querySelector("[data-graded-at]")?.textContent`;
/** Holds the page's 640-wide still requests 1.5 s, counting those out; `out` stays up a moment after each lands, while the page puts it on screen. */
const slow = (page: Page) =>
  page.eval(`(() => {
    if (window.stills) return Object.assign(window.stills, { seen: 0 });
    const get = window.fetch.bind(window);
    window.stills = { out: 0, seen: 0, refuse: false };
    window.fetch = async (url, ...rest) => {
      if (!String(url).includes("w=640")) return get(url, ...rest);
      window.stills.seen++;
      window.stills.out++;
      try {
        await new Promise((r) => setTimeout(r, 1500));
        if (window.stills.refuse) {
          return new Response(JSON.stringify({ error: "Refused for the test." }), { status: 500 });
        }
        return await get(url, ...rest);
      } finally {
        setTimeout(() => window.stills.out--, 300);
      }
    };
  })()`);
const seen = (page: Page, n: number) => page.until(`window.stills.seen >= ${n}`, 10_000);
const alert = `document.querySelector('[role="alert"]')?.textContent ?? ""`;
const landed = (page: Page) => page.until(`window.stills.out === 0`, 20_000);

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "going back to a still being replaced",
  () => {
    let chrome: Awaited<ReturnType<typeof launch>>;
    let server: { url: string; stop: () => Promise<void> | void };
    let page: Page;

    beforeAll(async () => {
      mkdirSync(home, { recursive: true });
      const real = saved.home ?? join(homedir(), ".mockingbird");
      for (const d of ["bin", "models", "fonts"]) {
        if (existsSync(join(real, d))) symlinkSync(join(real, d), join(home, d));
      }
      process.env.MOCKINGBIRD_HOME = home;
      process.env.MOCKINGBIRD_PROJECTS = join(root, "projects");
      const { startServer } = await import("../../daemon/src/workspace/server.ts");
      const { scripted } = await import("../../../packages/agents/src/index.ts");
      server = await startServer({ home, agents: [scripted(script)], page: buildPage() });
      chrome = await launch();
      page = await chrome.open("about:blank");
      await page.view({ width: 1600, height: 1000, dark: true });
      await page.goto(server.url);
      await page.until(`document.documentElement.dataset.ready === "true"`);
      await page.click("New project");
      await page.type('[role="dialog"] input', "Return");
      await page.click("Create", '[role="dialog"] button');
      await page.until(`document.querySelector("#message")`);
      await page.type("#message", "Add the clip");
      await page.click("Send");
      await page.until(`document.body.innerText.includes("Done: Add the clip")`, 30_000);
      const before = await page.eval<string>(`document.querySelector("video")?.src ?? ""`);
      await page.click("Render a preview", "button:not(:disabled)");
      await page.until(rendered(before), 120_000);
      await dockShows(page, "Colour");
    }, 240_000);
    afterAll(async () => {
      try {
        await chrome?.close();
        await server?.stop();
      } finally {
        for (const [k, v] of [
          ["MOCKINGBIRD_HOME", saved.home],
          ["MOCKINGBIRD_PROJECTS", saved.projects],
        ] as const) {
          if (v === undefined) delete process.env[k];
          else process.env[k] = v;
        }
        await removeDir(root);
      }
    });

    test("a seek to 0:00.5 and back to 1 leaves the still of 1", async () => {
      await stillOf(page, 1);
      await slow(page);
      await page.eval(`document.querySelector("video").currentTime = 0.5`);
      await seen(page, 1);
      await page.eval(`document.querySelector("video").currentTime = 1`);
      await landed(page);
      expect(await page.eval<string>(BADGE)).toBe(" · 0:01.0");
    }, 60_000);

    test("a look and its undo leave the still of the grade", async () => {
      await stillOf(page, 1);
      const w = 64;
      const h = 36;
      const was = await read(page, STILL, w, h);
      await slow(page);
      await page.click("Warm film", "#dock-panel button");
      await seen(page, 1);
      await page.click("Teal & orange", "#dock-panel button");
      await landed(page);
      const now = await read(page, STILL, w, h);
      expect(meanDiff(now.rgb, was.rgb)).toBeLessThan(1);
      // The other look is a different picture, so this isn't the same one by accident.
      await page.click("Warm film", "#dock-panel button");
      await seen(page, 2);
      await landed(page);
      expect(meanDiff((await read(page, STILL, w, h)).rgb, was.rgb)).toBeGreaterThan(2);
    }, 60_000);

    test("going back to the still on screen clears a refusal of the one left", async () => {
      await stillOf(page, 1);
      await slow(page);
      await page.eval(`window.stills.refuse = true`);
      await page.eval(`document.querySelector("video").currentTime = 0.5`);
      // The refusal of the still that's wanted shows.
      await page.until(`(${alert}).includes("Refused for the test.")`, 20_000);
      await page.eval(`window.stills.refuse = false`);
      await page.eval(`document.querySelector("video").currentTime = 1`);
      await page.until(`(${alert}) === ""`, 5_000);
    }, 60_000);
  },
);
