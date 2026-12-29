import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { Script } from "../../../packages/agents/src/index.ts";
import { edit } from "../../../packages/timeline/src/index.ts";
import { buildPage, dockShows, launch, type Page, removeDir } from "./browser.ts";
import { ffmpeg } from "./pixels.ts";

/**
 * Colour's list of references on the real workspace server (#953): a file brought into the
 * library while its Match page is open joins the list, and a list that failed to come does once
 * the page has reached the server again.
 */

const root = mkdtempSync(join(tmpdir(), "web-colour-refs-"));
const home = join(root, "home");
const saved = { home: process.env.MOCKINGBIRD_HOME, projects: process.env.MOCKINGBIRD_PROJECTS };

const script: Script = function* (turn) {
  const footage = join(root, "projects", "References", "footage");
  mkdirSync(footage, { recursive: true });
  ffmpeg(
    ...["-f", "lavfi", "-i", "smptehdbars=size=640x360:rate=30:duration=2"],
    ...["-vf", "format=yuv420p", join(footage, "bars.mp4")],
  );
  const [f] = new Bun.Glob("**/videos/*/project.json").scanSync(join(home, "threads"));
  edit(join(home, "threads", f as string), [
    { op: "add", type: "clip", path: "../../footage/bars.mp4", from: 0, to: 2 },
  ]);
  yield { type: "text", id: "t1", delta: `Done: ${turn.text}` };
};

const names = (page: Page) =>
  page.eval<string[]>(
    `[...document.querySelectorAll('#dock-panel ul[aria-label="References"] button')].map((b) => b.ariaLabel.replace("Reference ", ""))`,
  );
const has = (page: Page, name: string) =>
  page.until(`document.querySelector('[aria-label="Reference ${name}"]')`, 10_000);

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the colour tab's references", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let server: { url: string; stop: () => Promise<void> | void };
  let page: Page;

  /** Brings a new picture into the project's library, as the Library beside Colour does. */
  const bring = async (name: string) => {
    const file = join(root, name);
    ffmpeg("-f", "lavfi", "-i", "color=c=orange:s=320x180", "-frames:v", "1", file);
    expect(
      await page.eval<number>(`(async () => {
        const { projects } = await (await fetch("/api/state")).json();
        const r = await fetch("/api/projects/" + projects[0].id + "/library", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: ${JSON.stringify(JSON.stringify({ files: [file] }))},
        });
        return r.status;
      })()`),
    ).toBe(200);
  };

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
    // The page's socket, taken as it says which thread it watches.
    await page.eval(`(() => {
      const say = WebSocket.prototype.send;
      WebSocket.prototype.send = function (m) { window.socket = this; return say.call(this, m); };
    })()`);
    await page.click("New project");
    await page.type('[role="dialog"] input', "References");
    await page.click("Create", '[role="dialog"] button');
    await page.until(`document.querySelector("#message")`);
    await page.type("#message", "Add the clip");
    await page.click("Send");
    await page.until(`document.body.innerText.includes("Done: Add the clip")`, 30_000);
    await dockShows(page, "Colour");
    await page.until(`document.querySelector("#dock-panel [aria-label='Clips']")`, 20_000);
    await page.click("Match", '#dock-panel [role="tab"]');
    await has(page, "bars.mp4");
  }, 120_000);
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

  test("a picture added to the library while Match is open joins the list", async () => {
    expect(await names(page)).toEqual(["bars.mp4"]);
    await bring("note.png");
    await has(page, "note.png");
    expect((await names(page)).sort()).toEqual(["bars.mp4", "note.png"]);
  }, 30_000);

  test("a list that failed to come does once the page is back in touch", async () => {
    // The list's request fails as it does while the engine is away.
    await page.eval(`(() => {
      window.real = window.fetch;
      window.fetch = (u, o) => /\\/colour$/.test(String(u)) ? Promise.reject(new TypeError("Failed to fetch")) : window.real(u, o);
    })()`);
    await dockShows(page, "Timeline");
    await dockShows(page, "Colour");
    await page.until(`document.querySelector("#dock-panel section[aria-label=Match]")`);
    await Bun.sleep(300);
    expect(await names(page)).toEqual([]);
    await page.eval(`window.fetch = window.real; window.socket.close();`);
    await has(page, "bars.mp4");
  }, 30_000);
});
