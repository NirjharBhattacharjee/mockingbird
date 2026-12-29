import { afterAll, describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { buildPage, launch, removeDir, sideShows, startChanges, versionsIn } from "./browser.ts";

/**
 * What Review says of a frame of the video that's slow to make, or that ran out of time, and that
 * neither holds up the others (#1196): the real server and page, with a stand-in for the engine.
 * With MOCKINGBIRD_SHOTS set, each is saved there as a picture.
 */

const root = mkdtempSync(join(tmpdir(), "web-slow-still-"));
afterAll(() => removeDir(root));
const shots = process.env.MOCKINGBIRD_SHOTS;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("a slow still (integration)", () => {
  test("says it's being made or couldn't be, and holds up no other", async () => {
    process.env.MOCKINGBIRD_PROJECTS = join(root, "projects");
    const { startServer } = await import("../../daemon/src/workspace/server.ts");
    const { TOO_LONG } = await import("../../daemon/src/workspace/engine.ts");
    const { scripted } = await import("../../../packages/agents/src/index.ts");
    const { edit } = await import("../../../packages/timeline/src/index.ts");
    const { saveVersion } = await import("../../../packages/versions/src/index.ts");
    const clip = join(root, "a.mp4");
    const made = Bun.spawnSync(
      [
        ...["ffmpeg", "-nostdin", "-loglevel", "error", "-f", "lavfi"],
        ...["-i", "testsrc=duration=3:size=640x360:rate=25", "-pix_fmt", "yuv420p", clip],
      ],
      { stdin: "ignore" },
    );
    expect(made.exitCode).toBe(0);
    // The engine: a frame with "Slow" in it waits to be let go, and one with "Late" runs out of time.
    const asked = { Slow: 0, Quick: 0, Late: 0 };
    let letGo = () => {};
    const held = new Promise<void>((r) => {
      letGo = r;
    });
    const server = await startServer({
      home: join(root, "home"),
      agents: [scripted()],
      page: buildPage(),
      ask: async ({ dir, args }) => {
        const said = readFileSync(String(args.project), "utf8");
        const is = (["Slow", "Late", "Quick"] as const).find((k) => said.includes(k)) ?? "Quick";
        asked[is]++;
        if (is === "Late") throw new Error(TOO_LONG);
        if (is === "Slow") await held;
        copyFileSync(clip, join(dir, "frame-draft-1.mp4"));
        return "";
      },
    });
    const chrome = await launch();
    try {
      const page = await chrome.open("about:blank");
      page.expectError(/^404 from .*\/frame\?/); // the one that runs out of time
      const shot = async (name: string) => {
        if (!shots) return;
        mkdirSync(shots, { recursive: true });
        await page.shot(join(shots, `${name}.png`));
      };
      await page.view({ width: 1440, height: 900 });
      await page.goto(server.url);
      await page.until(`document.documentElement.dataset.ready === "true"`);
      await page.click("New project");
      await page.type('[role="dialog"] input', "Stills film");
      await page.click("Create", '[role="dialog"] button');
      await page.until(`document.body.innerText.includes("Nothing is on the timeline yet.")`);
      const threads = join(root, "home", "threads");
      const [rel] = new Bun.Glob("**/videos/*/project.json").scanSync(threads);
      const file = join(threads, rel ?? "");
      const dir = dirname(dirname(dirname(file)));
      copyFileSync(clip, join(dirname(file), "a.mp4"));
      edit(file, [
        { op: "add", type: "clip", path: "a.mp4", from: 0, to: 3 },
        { op: "add", type: "text", text: "Slow", from: 0, to: 0.8, y: 0.2 },
        { op: "add", type: "text", text: "Quick", from: 1, to: 1.8, y: 0.2 },
        { op: "add", type: "text", text: "Late", from: 2, to: 2.8, y: 0.2 },
        { op: "set", look: { skipped: true, by: "user" } },
      ]);
      saveVersion(dir);
      for (const id of ["t1", "t2", "t3"]) {
        edit(file, [{ op: "set", id, y: 0.8 }]);
        saveVersion(dir);
      }
      await page.eval("window.old = true; location.reload()");
      const panel = `document.querySelector('#review-panel')`;
      await page.until(`!window.old && document.documentElement.dataset.ready === "true"`);
      await startChanges(page);
      await page.until(`${versionsIn(panel)} > 4`);
      // The page's half minute before it asks again goes by in a second.
      await page.eval(`(() => {
        const { setTimeout } = window;
        window.waits = 0;
        window.setTimeout = (f, ms, ...a) => {
          if (!(ms > 30_000 && ms < 40_000)) return setTimeout(f, ms, ...a);
          return setTimeout(() => { f(); window.waits++; }, 1000);
        };
      })()`);
      await sideShows(page, "Changes");
      await page.click("History", "#review-panel button");
      const row = (word: string) =>
        `[...document.querySelectorAll('#review-panel [aria-label="History"] > li')].find((li) => li.innerText.includes('"${word}"'))`;
      const open = async (word: string) => {
        await page.until(row(word));
        await page.eval(`${row(word)}.querySelector("button").click()`);
      };
      const drawn = (word: string) =>
        `(() => { const i = [...${row(word)}.querySelectorAll('img:not([alt=""])')]; return i.length === 2 && i.every((x) => x.naturalWidth > 0); })()`;
      const says = (word: string, what: string) =>
        `${row(word)}.innerText.includes(${JSON.stringify(what)})`;

      await open("Slow");
      await page.until(says("Slow", "Before: being made…"));
      await page.until(says("Slow", "After: being made…"));
      for (const end = Date.now() + 10_000; asked.Slow < 2 && Date.now() < end; ) {
        await Bun.sleep(20);
      }
      // Both of the slow row's are being made now, and another row's still come.
      expect(asked.Slow).toBe(2);
      await open("Quick");
      await page.until(drawn("Quick"));
      await page.until(`!${says("Quick", "being made")}`);
      expect(await page.eval<boolean>(drawn("Slow"))).toBe(false);
      await shot("slow-still-making");

      const lost = "The before and after pictures couldn't be made.";
      await open("Late");
      await page.until(says("Late", lost));
      expect(asked.Late).toBe(2);
      // The page asks once more by itself, and the engine isn't started for it again.
      await page.until("window.waits === 2");
      const frames = `performance.getEntriesByType("resource").filter((r) => r.name.includes("/frame?") && r.name.includes("at=2&"))`;
      await page.until(`${frames}.length >= 4`);
      await page.until(says("Late", lost));
      await shot("slow-still-lost");
      expect(asked.Late).toBe(2);

      letGo();
      await page.until(drawn("Slow"));
      await page.until(`!${says("Slow", "being made")}`);
    } finally {
      letGo();
      await chrome.close();
      await server.stop();
    }
  }, 90_000);
});
