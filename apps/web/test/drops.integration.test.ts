import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Running } from "../../daemon/src/workspace/server.ts";
import { buildPage, launch, type Page, removeDir } from "./browser.ts";

/**
 * Things dragged onto the page (#911), on the real server with the scripted
 * agent, in the pinned headless Chrome.
 */

const root = realpathSync.native(mkdtempSync(join(tmpdir(), "web-drops-")));
afterAll(() => removeDir(root));

const BOX = "#message";
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("drops and drafts (integration)", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let dist: string;
  let server: Running | undefined;
  beforeAll(async () => {
    dist = buildPage();
    chrome = await launch();
  });
  afterAll(() => chrome?.close());
  afterEach(async () => {
    await server?.stop();
    server = undefined;
  });

  /** A project with two threads, and the page on the first. */
  async function setup() {
    const { startServer } = await import("../../daemon/src/workspace/server.ts");
    const { scripted } = await import("../../../packages/agents/src/index.ts");
    const home = mkdtempSync(join(root, "home-"));
    process.env.MOCKINGBIRD_PROJECTS = join(home, "projects");
    const s = await startServer({ home, port: 0, agents: [scripted()], page: dist });
    server = s;
    const call = async (path: string, body: unknown) => {
      const res = await fetch(`http://127.0.0.1:${s.port}${path}`, {
        method: "POST",
        headers: { authorization: `Bearer ${s.token}`, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      return (await res.json()) as Record<string, string>;
    };
    const folder = join(home, "Film");
    mkdirSync(folder);
    const { project } = await call("/api/projects", { folder });
    const ids: string[] = [];
    for (let i = 0; i < 2; i++) {
      const { thread } = await call(`/api/projects/${project}/threads`, {});
      ids.push(thread as string);
    }
    const page = await chrome.open(`${s.url}#${ids[0]}`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    await page.until(`document.querySelector("${BOX}")`);
    return { page, ids };
  }

  const middle = (page: Page, selector: string) =>
    page.eval<{ x: number; y: number }>(
      `(() => { const r = document.querySelector('${selector}').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
    );

  test("a dropped folder says it couldn't be read, not that mockingbird is gone", async () => {
    const { page } = await setup();
    const clips = mkdtempSync(join(root, "clips-"));
    const at = await middle(page, BOX);
    await page.drag(at.x, at.y, { files: [clips] });
    await page.until(`document.body.innerText.includes("couldn't be read")`);
    const said = await page.eval<string>("document.body.innerText");
    expect(said).toContain("If it's a folder, drop the files in it instead.");
    expect(said).not.toContain("isn't running");

    // With mockingbird really gone, a file that can be read still says so.
    await server?.stop();
    server = undefined;
    const file = join(clips, "a.mp4");
    writeFileSync(file, "clip");
    await page.drag(at.x, at.y, { files: [file] });
    await page.until(`document.body.innerText.includes("mockingbird isn't running")`);
  }, 60_000);

  test("text dragged into the message box lands there, and a file still attaches", async () => {
    const { page } = await setup();
    await page.type(BOX, "Keep ");
    const at = await middle(page, BOX);
    await page.drag(at.x, at.y, { text: "this part" });
    await page.until(`document.querySelector("${BOX}").value.includes("this part")`);
    expect(await page.eval<string>(`document.querySelector("${BOX}").value`)).toContain("Keep ");

    const file = join(mkdtempSync(join(root, "one-")), "take.mp4");
    writeFileSync(file, "clip");
    await page.drag(at.x, at.y, { files: [file], text: "with words" });
    await page.until(`document.body.innerText.includes("1 file attached")`);
  }, 60_000);

  test("a file dropped beside the message box is refused, not opened", async () => {
    const { page } = await setup();
    const file = join(mkdtempSync(join(root, "beside-")), "notes.txt");
    writeFileSync(file, "opened by the browser");
    await page.eval("window.stayed = true");
    await page.drag(700, 200, { files: [file] });
    await Bun.sleep(500);
    expect(await page.eval<boolean>("window.stayed === true")).toBe(true);
    const refused = await page.eval<string>(`(() => {
      const data = new DataTransfer();
      data.items.add(new File(["x"], "x.mp4"));
      const e = new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: data });
      document.querySelector("main").dispatchEvent(e);
      return e.defaultPrevented + " " + data.dropEffect;
    })()`);
    expect(refused).toBe("true none");
  }, 60_000);
});
