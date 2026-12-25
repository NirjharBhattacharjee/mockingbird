import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, renameSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { Script } from "../../../packages/agents/src/index.ts";
import { edit } from "../../../packages/timeline/src/index.ts";
import { buildPage, dockShows, launch, type Page, removeDir } from "./browser.ts";
import { ffmpeg } from "./pixels.ts";

/** A grade's LUT gone from the library (#1191): the player and the Colour tab name it, on the real server and engine. */

const root = mkdtempSync(join(tmpdir(), "web-lut-gone-"));
const home = join(root, "home");
const saved = { home: process.env.MOCKINGBIRD_HOME, projects: process.env.MOCKINGBIRD_PROJECTS };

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
      const player = `The preview couldn't be made. ${LUT} Import it again or change the grade, then try again.`;

      renameSync(lut, `${lut}.away`);
      await dockShows(page, "Colour");
      await page.until(said("#dock-panel"), 20_000);
      // Not that the clip has no picture, and never the path.
      expect(await page.eval<string>(said("#dock-panel"))).toBe(
        `The graded picture didn't come. ${LUT} Import it again or choose another.`,
      );
      await page.click("Render a preview", "button:not(:disabled)");
      await page.until(`${said("#review-panel")} === ${JSON.stringify(player)}`, 30_000);
      await shot(page, "lut-gone");

      // Back in the library: both stop saying so, without a reload.
      renameSync(`${lut}.away`, lut);
      await back();
      await page.until(`!(${said("#review-panel")}) && !(${said("#dock-panel")})`, 20_000);
      await page.until(`document.querySelector('img[data-graded="after"]')`, 20_000);

      // Gone again, and the grade changed to go without it.
      renameSync(lut, `${lut}.away`);
      await page.click("Render a preview", "button:not(:disabled)");
      await page.until(`${said("#review-panel")} === ${JSON.stringify(player)}`, 30_000);
      await page.eval(`(() => {
        const s = document.querySelector('#dock-panel select[aria-label="LUT"]');
        s.value = "";
        s.dispatchEvent(new Event("change", { bubbles: true }));
      })()`);
      await page.click("Save grade", "button:not(:disabled)");
      await page.until(`!(${said("#review-panel")}) && !(${said("#dock-panel")})`, 20_000);
    } finally {
      await chrome.close();
      await server.stop();
    }
  }, 120_000);
});
