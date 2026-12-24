import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Script } from "../../../packages/agents/src/index.ts";
import type { Running } from "../../daemon/src/workspace/server.ts";
import { buildPage, launch, type Page, removeDir } from "./browser.ts";

/**
 * Things dragged onto the page (#911), and a half-filled answer to the agent's
 * questions (#912), on the real server with the scripted agent, in the pinned
 * headless Chrome.
 */

const root = realpathSync.native(mkdtempSync(join(tmpdir(), "web-drops-")));
afterAll(() => removeDir(root));

const ASK = {
  questions: [
    {
      question: "Which mood?",
      header: "Mood",
      multiSelect: false,
      options: [{ label: "Bright morning" }, { label: "Quiet night" }],
    },
    {
      question: "Where will it go?",
      header: "Where",
      multiSelect: true,
      options: [{ label: "YouTube" }, { label: "Instagram" }],
    },
  ],
};

const script: Script = function* () {
  yield { type: "question", id: "q1", title: "Two things", tool: "AskUserQuestion", input: ASK };
  yield { type: "text", id: "t1", delta: "Thanks." };
};

const BOX = "#message";
const CARD = `[...document.querySelectorAll('[aria-label="A question for you"]')].at(-1)`;
/** The newest card's picks and typed texts. */
const HALF = `(() => { const c = ${CARD}; return [
  [...c.querySelectorAll('button[aria-pressed="true"]')].map((b) => b.textContent),
  [...c.querySelectorAll('input')].map((i) => i.value),
]; })()`;
const STORED = `Object.keys(sessionStorage).filter((k) => k.includes(":question:"))`;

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
    const s = await startServer({ home, port: 0, agents: [scripted(script)], page: dist });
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
    await page.until(`document.body.innerText.includes("is a folder")`);
    const said = await page.eval<string>("document.body.innerText");
    expect(said).toContain("a folder can't be added. Drop the files in it instead.");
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

  test("a file deleted while it waits its turn is named, not mockingbird gone", async () => {
    const { page } = await setup();
    const clips = mkdtempSync(join(root, "turns-"));
    const [first, second] = ["first.mp4", "second.mp4"].map((n) => join(clips, n)) as [
      string,
      string,
    ];
    writeFileSync(first, "clip");
    writeFileSync(second, "clip");
    // The first upload is held back until the second file is gone from the disk.
    await page.eval(`(() => {
      const real = window.fetch;
      window.fetch = (url, init) => {
        if (window.go || !String(url).startsWith("/api/uploads?")) return real(url, init);
        return new Promise((r) => { window.go = r; }).then(() => real(url, init));
      };
    })()`);
    const at = await middle(page, BOX);
    await page.drag(at.x, at.y, { files: [first, second] });
    await page.until("window.go");
    rmSync(second);
    await page.eval("window.go()");
    await page.until(`document.body.innerText.includes("second.mp4 couldn't be read")`);
    expect(await page.eval<string>("document.body.innerText")).not.toContain("isn't running");
  }, 60_000);

  test("a link is refused anywhere but on a text field", async () => {
    const { page } = await setup();
    const over = (selector: string) =>
      page.eval<boolean>(`(() => {
        const data = new DataTransfer();
        data.setData("text/uri-list", "https://example.com/");
        const e = new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: data });
        document.querySelector("${selector}").dispatchEvent(e);
        return e.defaultPrevented;
      })()`);
    expect(await over("main form button")).toBe(true);
    expect(await over("main")).toBe(true);
    expect(await over(BOX)).toBe(false);
  }, 60_000);

  test("half-filled answers survive another thread and a reload, and go once answered", async () => {
    const { page, ids } = await setup();
    await page.type(BOX, "Ask me");
    await page.click("Send", "main button");
    await page.until(CARD);
    // Nothing picked yet, so nothing is kept.
    expect(await page.eval(`${STORED}.length`)).toBe(0);
    await page.click("Bright morning");
    await page.click("YouTube");
    await page.eval(`${CARD}.querySelectorAll("input")[1].focus()`);
    await page.text("Our own website");
    const half = [
      ["Bright morning", "YouTube"],
      ["", "Our own website"],
    ];
    expect(await page.eval(HALF)).toEqual(half);

    await page.eval(`location.hash = "${ids[1]}"`);
    await page.until(`!${CARD}`);
    await page.eval(`location.hash = "${ids[0]}"`);
    await page.until(CARD);
    expect(await page.eval(HALF)).toEqual(half);

    await page.eval("window.old = true; location.reload()");
    await page.until(`!window.old && ${CARD}`);
    expect(await page.eval(HALF)).toEqual(half);

    await page.click("Send answers");
    await page.until(`document.body.innerText.includes("Thanks.")`);
    await page.until(`${STORED}.length === 0`);

    // The next question, the same words again, starts empty.
    await page.type(BOX, "Again");
    await page.click("Send", "main button");
    await page.until(`document.querySelectorAll('[aria-label="A question for you"]').length === 2`);
    expect(await page.eval(HALF)).toEqual([[], ["", ""]]);
    await page.click("Bright morning");
    await page.until(`${STORED}.length === 1`);
    await page.click("Put aside");
    await page.until(`${STORED}.length === 0`);
  }, 60_000);
});
