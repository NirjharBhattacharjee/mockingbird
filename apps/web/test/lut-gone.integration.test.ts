import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, symlinkSync, utimesSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { Script } from "../../../packages/agents/src/index.ts";
import { edit } from "../../../packages/timeline/src/index.ts";
import { buildPage, dockShows, launch, move, type Page, removeDir, rendered } from "./browser.ts";
import { compared, ffmpeg, LIVE as LIVE_VIEW, read, STILL } from "./pixels.ts";

/** A grade's LUT gone from the library (#1191): the player and the Colour tab name it, on the real server and engine. */

const root = mkdtempSync(join(tmpdir(), "web-lut-gone-"));
const home = join(root, "home");
const saved = { home: process.env.MOCKINGBIRD_HOME, projects: process.env.MOCKINGBIRD_PROJECTS };

const LIVE = `document.querySelector("${LIVE_VIEW}")`;

const script: Script = function* (turn) {
  const footage = join(root, "projects", "Harbour", "footage");
  mkdirSync(footage, { recursive: true });
  ffmpeg(
    ...["-f", "lavfi", "-i", "smptehdbars=size=640x360:rate=30:duration=2"],
    ...["-pix_fmt", "yuv420p", join(footage, "clip-a.mp4")],
  );
  const [file] = new Bun.Glob("**/videos/*/project.json").scanSync(join(home, "threads"));
  const project = join(home, "threads", file ?? "");
  edit(project, [{ op: "add", type: "clip", path: "../../footage/clip-a.mp4", from: 0, to: 2 }]);
  edit(project, [{ op: "set", id: "c1", effects: [{ name: "grade", lut: "my-look" }] }]);
  yield { type: "text", id: "t1", delta: `Done: ${turn.text}` };
};

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("a grade's LUT gone", () => {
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

  test("Render and Colour name it, until it's back or the grade is changed", async () => {
    const { startServer } = await import("../../daemon/src/workspace/server.ts");
    const { scripted } = await import("../../../packages/agents/src/index.ts");
    const { saveLut } = await import("../../daemon/src/colour/library.ts");
    const { LOOKS } = await import("../../daemon/src/guide.ts");
    const lut = saveLut("my-look", await Bun.file(join(LOOKS, "punchy.cube")).text());
    const server = await startServer({ home, agents: [scripted(script)], page: buildPage() });
    const chrome = await launch();
    const shot = async (page: Page, name: string) => {
      if (process.env.SHOTS) await page.shot(join(process.env.SHOTS, `${name}.png`));
    };
    try {
      const page = await chrome.open("about:blank");
      page.expectError(/^422 from .*my-look/);
      await page.view({ width: 1600, height: 1000, dark: true });
      await page.goto(server.url);
      await page.until(`document.documentElement.dataset.ready === "true"`);
      await page.click("New project");
      await page.type('[role="dialog"] input', "Harbour");
      await page.click("Create", '[role="dialog"] button');
      await page.until(`document.querySelector("#message")`);
      await page.type("#message", "Grade it");
      await page.click("Send");
      await page.until(`document.body.innerText.includes("Done: Grade it")`, 30_000);
      const back = () => page.eval(`window.dispatchEvent(new Event("focus"))`);
      const said = (at: string) =>
        `[...document.querySelectorAll('${at} [role="alert"]')].map((a) => a.innerText).join("|")`;
      const LUT = `The LUT "my-look" isn't in your library.`;
      const player = `The preview couldn't be made. ${LUT} Ask the agent to import it again, or change the grade, then try again.`;

      const LAST = `The graded picture didn't come, so the last one is showing. ${LUT} Ask the agent to import it again, or choose another.`;
      const NONE = LAST.replace(", so the last one is showing", "");
      const says = (at: string, text: string) =>
        page.until(`${said(at)} === ${JSON.stringify(text)}`, 30_000);
      const quiet = () =>
        page.until(`!(${said("#review-panel")}) && !(${said("#dock-panel")})`, 20_000);
      const render = () => page.click("Render a preview", "button:not(:disabled)");

      const before = await page.eval<string>(`document.querySelector("video")?.src ?? ""`);
      await render();
      await page.until(rendered(before), 60_000);
      await dockShows(page, "Colour");
      await page.until(`${LIVE}?.dataset.lut && document.querySelector('${STILL}')`, 30_000);

      // Replaced by another of its name with the tab open (#1224): the still and the live view are of
      // the new one without a reload, and nothing is asked for when the page looks and it's the same.
      await page.eval(`(() => {
        const ask = window.fetch;
        window.asks = { lut: 0, still: 0, video: 0 };
        window.fetch = async (...a) => {
          const url = new URL(String(a[0]), location.origin);
          const r = await ask(...a);
          const k = url.pathname.split("/").at(-1);
          // The tab's own still, not the looks' small ones.
          if (k in window.asks && (k !== "still" || url.searchParams.get("w") === "640")) window.asks[k]++;
          return r;
        };
      })()`);
      const asks = () =>
        page.eval<{ lut: number; still: number; video: number }>("({ ...window.asks })");
      const colours = async () =>
        [await read(page, STILL, 64, 36), await read(page, LIVE_VIEW, 64, 36)] as const;
      const old = await colours();
      const first = await page.eval<string>(`document.querySelector('${STILL}').src`);
      const looked = async () => {
        const { video } = await asks();
        await back();
        await page.until(`window.asks.video > ${video}`);
        await Bun.sleep(700);
      };
      await looked();
      expect(await asks()).toMatchObject({ lut: 0, still: 0 });
      const punchy = await Bun.file(lut).text();
      const grey = "LUT_3D_SIZE 2\n".concat("0.5 0.5 0.5\n".repeat(8));
      saveLut("my-look", grey);
      // Dated before the preview, as one copied in can be, so the live view stays on over it.
      utimesSync(lut, new Date("2020-01-01"), new Date("2020-01-01"));
      await looked();
      await page.until("window.asks.lut === 1 && window.asks.still === 1");
      await page.until(`${LIVE}?.dataset.lut?.includes("replaced=1")`);
      await page.until(`document.querySelector('${STILL}').src !== ${JSON.stringify(first)}`);
      const now = await colours();
      for (const i of [0, 1] as const) {
        expect(compared("the LUT before and after", old[i], now[i])).toBeGreaterThan(20);
        expect(compared("grey", now[i], Buffer.alloc(64 * 36 * 3, 128))).toBeLessThan(4);
      }
      await looked();
      expect(await asks()).toMatchObject({ lut: 1, still: 1 });
      // Dated after it, the preview is from before the change: the live view is back with the next one.
      const rendering = await page.eval<string>(`document.querySelector("video").src`);
      saveLut("my-look", punchy);
      await looked();
      await page.until(`window.asks.still === 2 && !${LIVE}`);
      await render();
      await page.until(rendered(rendering), 60_000);
      await page.until(`${LIVE}?.dataset.lut`, 30_000);
      for (const [i, c] of (await colours()).entries()) {
        expect(compared("the first LUT again", old[i as 0 | 1], c)).toBeLessThan(2);
      }

      // Gone with the tab open: it says so once the page looks, though it still has its picture.
      await move(lut, `${lut}.away`);
      await back();
      await says("#dock-panel", LAST);
      await render();
      await says("#review-panel", player);
      await shot(page, "lut-gone");

      // Opened without it: not that the clip has no picture, and never the path.
      await page.eval("window.old = true; location.reload()");
      await page.until(`!window.old && document.documentElement.dataset.ready === "true"`);
      await page.until(`document.querySelector('#dock [role="tab"][aria-selected="true"]')`);
      await says("#dock-panel", NONE);
      expect(await page.eval<string>(`${LIVE}?.dataset.lut ?? ""`)).toBe("");

      // Back in the library: it stops saying so without a reload or a render, and the live view has it too.
      await move(`${lut}.away`, lut);
      await back();
      await quiet();
      await page.until(`${LIVE}?.dataset.lut && document.querySelector('${STILL}')`, 20_000);

      // Gone and back before the page has looked, with the grade changed in between: the live view
      // was refused that grade's LUT once, and gets it.
      await move(lut, `${lut}.away`);
      await page.eval(`(() => {
        const ask = window.fetch;
        window.fetch = async (...a) => {
          const r = await ask(...a);
          if (!r.ok && String(a[0]).startsWith("/api/lut")) window.refused = a[0];
          return r;
        };
        const s = document.querySelector('[role="slider"][aria-label="Exposure"]');
        s.focus();
        for (const type of ["keydown", "keyup"])
          s.dispatchEvent(new KeyboardEvent(type, { bubbles: true, key: "ArrowRight", shiftKey: true }));
      })()`);
      await page.until(`window.refused?.includes("exposure")`, 20_000);
      await move(`${lut}.away`, lut);
      await back();
      await page.until(`${LIVE}?.dataset.lut?.includes("exposure")`, 20_000);
      await quiet();

      // Gone and back once a render has named it: both stop.
      await move(lut, `${lut}.away`);
      await render();
      await says("#review-panel", player);
      await says("#dock-panel", LAST);
      await move(`${lut}.away`, lut);
      await back();
      await quiet();

      // Gone again, and the grade changed to go without it.
      await move(lut, `${lut}.away`);
      await render();
      await says("#review-panel", player);
      await says("#dock-panel", LAST);
      await page.eval(`(() => {
        const s = document.querySelector('#dock-panel select[aria-label="LUT"]');
        s.value = "";
        s.dispatchEvent(new Event("change", { bubbles: true }));
      })()`);
      await page.until(`!(${said("#dock-panel")})`, 20_000);
      await page.click("Save grade", "button:not(:disabled)");
      await quiet();

      // The longest name there is, with nowhere to break it, stays inside a phone's screen.
      const [file] = new Bun.Glob("**/videos/*/project.json").scanSync(join(home, "threads"));
      const long = "a".repeat(64);
      edit(join(home, "threads", file ?? ""), [
        { op: "set", id: "c1", effects: [{ name: "grade", lut: long }] },
      ]);
      await page.view({ width: 390, height: 800 });
      await back();
      await page.click("Tabs", "header button");
      await page.until(`!document.querySelector('[role="progressbar"]')`, 30_000);
      await render();
      await page.until(`(${said("#review-panel")}).includes("${long}")`, 30_000);
      await shot(page, "lut-gone-phone");
      const over = `[...document.querySelectorAll("#review-panel, #review-panel *")].filter((e) => e.checkVisibility() && e.getBoundingClientRect().right > innerWidth + 1).length`;
      expect(await page.eval<number>(over)).toBe(0);
    } finally {
      await chrome.close();
      await server.stop();
    }
  }, 180_000);
});
