import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Running } from "../../daemon/src/workspace/server.ts";
import {
  allText,
  buildPage,
  GIT_WORDS,
  launch,
  type Page,
  removeDir,
  startChanges,
  versionsIn,
} from "./browser.ts";

/**
 * Keeping a thread's edit on the real server, with the scripted agent, in
 * the pinned headless Chrome (#441): settling one whose edit was never kept
 * asks first, the versions say which one the video holds, and going back
 * shows the new version as soon as the server has it.
 */

const root = realpathSync.native(mkdtempSync(join(tmpdir(), "web-keeping-")));
afterAll(() => removeDir(root));

const PANEL = `document.querySelector('#review-panel')`;
const cards = `[...${PANEL}.querySelectorAll('[aria-label="History"] > li')]`;
/** Each version's title and badges, newest first, from History (#666). */
const listed = async (page: Page) => {
  await page.click("History", "#review-panel button");
  return page.eval<string[]>(
    `${cards}.map((li) => [...li.querySelector("button").lastElementChild.firstElementChild.children].slice(0, -1).map((e) => e.innerText).join(" | "))`,
  );
};
/** What the list's Settled entry says: "Settled threads: 2". */
const nav = (page: Page) =>
  page.eval<string>(`document.querySelector('button[aria-label^="Settled threads"]').ariaLabel`);

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "keeping a thread's edit (integration)",
  () => {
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

    /** A project of one clip, and `threads` threads of it, on the real server. */
    async function setup(threads: number) {
      const { startServer } = await import("../../daemon/src/workspace/server.ts");
      const { scripted } = await import("../../../packages/agents/src/index.ts");
      const { edit } = await import("../../../packages/timeline/src/index.ts");
      const { workspaceDb } = await import("../../daemon/src/workspace/projects.ts");
      const home = mkdtempSync(join(root, "home-"));
      process.env.MOCKINGBIRD_PROJECTS = join(home, "projects");
      // A draft never finishes: nothing here waits on ffmpeg.
      const draft = () => ({ done: new Promise<void>(() => {}), stop() {} });
      const s = await startServer({ home, port: 0, agents: [scripted()], page: dist, draft });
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
      mkdirSync(join(folder, "footage"), { recursive: true });
      writeFileSync(join(folder, "footage", "a.mp4"), "not really a video");
      const clip = { op: "add", type: "clip", path: "../../footage/a.mp4" } as const;
      edit(join(folder, "videos", "Film", "project.json"), [{ ...clip, from: 0, to: 2 }]);
      const { project } = await call("/api/projects", { folder });
      const ids: string[] = [];
      for (let i = 0; i < threads; i++) {
        const { thread } = await call(`/api/projects/${project}/threads`, {});
        await call(`/api/threads/${thread}`, { title: `Thread ${i + 1}` });
        ids.push(thread as string);
      }
      const db = workspaceDb(home);
      const dirs = ids.map((id) => db.thread(id)?.dir ?? "");
      db.close();
      return { s, call, ids, dirs, home };
    }

    /** Saves a version of `video` in the thread at `dir`, as the agent's edit would. */
    async function edited(dir: string, text: string, video = "Film") {
      const { edit } = await import("../../../packages/timeline/src/index.ts");
      const { saveVersion } = await import("../../../packages/versions/src/index.ts");
      edit(join(dir, "videos", video, "project.json"), [
        { op: "add", type: "text", text, from: 0, to: 1 },
      ]);
      saveVersion(dir);
    }

    const opened = async (s: Running, thread: string) => {
      const page = await chrome.open(`${s.url}#${thread}`);
      page.allowError(/^404 from .*\/still\?/); // the footage isn't really a video
      await page.until(`document.documentElement.dataset.ready === "true"`);
      await page.click("Tabs", "header button");
      await startChanges(page);
      await page.until(`${versionsIn(PANEL)} > 0`);
      return page;
    };

    /** Opens a thread's menu in the list and picks `what`. */
    const more = async (page: Page, title: string, what: string) => {
      const at = await page.eval<{ x: number; y: number }>(
        `(() => { const r = document.querySelector('button[aria-label="More for ${title}"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
      );
      await page.mouse("down", at.x, at.y);
      await page.mouse("up", at.x, at.y);
      const item = `[...document.querySelectorAll('[role="menuitem"]')].find((m) => m.innerText.includes("${what}"))`;
      await page.until(item);
      await page.eval(`${item}.click()`);
    };
    const settle = (page: Page, title: string) => more(page, title, "Settle");

    test("an edit that can't be kept says why in Changes, with no way to keep it", async () => {
      const { s, ids, dirs, home } = await setup(1);
      await edited(dirs[0] ?? "", "Hello");
      const main = join(realpathSync.native(join(home, "Film")), "videos", "Film");
      renameSync(main, join(home, "away"));
      symlinkSync(join(home, "away"), main, "junction");
      const page = await opened(s, ids[0] ?? "");
      await page.click("Changes", '#review-panel [role="tab"]');
      await page.until(`${PANEL}.innerText.includes("can't be kept")`);
      const said = await page.eval<string>(`${PANEL}.innerText`);
      expect(said).toContain('the folder "videos/Film" in the project is a link to another folder');
      expect(said).not.toContain("Keep this version");
      expect(said).not.toContain("nothing to compare");
      expect(said).not.toMatch(GIT_WORDS);
      await settle(page, "Thread 1");
      await page.until(`document.querySelector('[role="dialog"]')`);
    }, 60_000);

    test("settling a thread whose edit was never kept asks first, and one with nothing of its own doesn't", async () => {
      const { s, ids, dirs } = await setup(2);
      await edited(dirs[0] ?? "", "Hello");
      const page = await opened(s, ids[0] ?? "");
      expect(await nav(page)).toContain("Settled threads: 0");

      await settle(page, "Thread 1");
      await page.until(`document.querySelector('[role="dialog"]')`);
      const said = await page.eval<string>(`document.querySelector('[role="dialog"]').innerText`);
      expect(said).toContain("Settle Thread 1 without keeping its edit?");
      expect(said).toContain("isn't the video's current one");
      expect(said).toContain("bring the thread back");
      expect(said).not.toMatch(GIT_WORDS);
      await page.click("Cancel", '[role="dialog"] button');
      await page.until(`!document.querySelector('[role="dialog"]')`);
      expect(await nav(page)).toContain("Settled threads: 0");

      await settle(page, "Thread 1");
      await page.click("Settle", '[role="dialog"] button');
      await page.until(`document.querySelector('button[aria-label="Settled threads: 1"]')`);

      // Nothing of its own: nothing to lose, so no question.
      await settle(page, "Thread 2");
      await page.until(`document.querySelector('button[aria-label="Settled threads: 2"]')`);
      expect(await page.eval<boolean>(`!!document.querySelector('[role="dialog"]')`)).toBe(false);
    }, 60_000);

    test("the versions say which one the video holds, and which is the thread's latest", async () => {
      const { s, ids, dirs } = await setup(1);
      const page = await opened(s, ids[0] ?? "");
      // A new thread is the video as it is.
      expect(await listed(page)).toEqual(["Added to mockingbird | Latest | In the video"]);
      await edited(dirs[0] ?? "", "Hello");
      await page.eval("window.old = true; location.reload()");
      await page.until(`!window.old && document.documentElement.dataset.ready === "true"`);
      await startChanges(page);
      await page.until(`${versionsIn(PANEL)} === 2`);
      expect(await listed(page)).toEqual([
        'Text "Hello" added at 0:00.0 | Latest',
        "Added to mockingbird | In the video",
      ]);
      await page.click("Keep this version", "#review-panel button");
      await page.click("Keep it", '[role="dialog"] button');
      await page.until(
        `${allText(PANEL)}.includes("This thread's edit is the video's current one.")`,
      );
      expect(await listed(page)).toEqual([
        'Text "Hello" added at 0:00.0 | Latest | In the video',
        "Added to mockingbird",
      ]);
      expect(await page.eval<string>(allText("document.body"))).not.toMatch(GIT_WORDS);
    }, 60_000);

    test("a second thread's keep dialog doesn't list the video another thread made as removed (#987)", async () => {
      const { s, call, ids, dirs } = await setup(2);
      for (const [i, name] of ["One", "Two"].entries()) await edited(dirs[i] ?? "", "Hi", name);
      await call(`/api/threads/${ids[0]}/keep`, {});
      const page = await opened(s, ids[1] ?? "");
      await page.click("What changed", "#review-panel button");
      const said = await page.eval<string>(allText(PANEL));
      expect(said).toContain('In Two: Text "Hi" added');
      expect(said).not.toMatch(/removed|In One|replaces it/);
      await page.click("Keep this version", "#review-panel button");
      await page.until(`document.querySelector('[role="dialog"]')`);
      const asked = await page.eval<string>(`document.querySelector('[role="dialog"]').innerText`);
      expect(asked).toContain("Videos this thread didn't change stay as they are.");
      expect(asked).not.toMatch(/removed/);
      expect(asked).not.toMatch(GIT_WORDS);
      await page.click("Keep it", '[role="dialog"] button');
      await page.until(
        `${allText(PANEL)}.includes("This thread's edit is the video's current one.")`,
      );
    }, 60_000);

    test("with several videos, keeping names each one and takes the ones picked (#1186)", async () => {
      const { s, ids, dirs, home } = await setup(1);
      const dir = dirs[0] ?? "";
      await edited(dir, "Hello");
      const { edit } = await import("../../../packages/timeline/src/index.ts");
      for (const name of ["Film calm", "Film loud"]) {
        const clip = { op: "add", type: "clip", path: "../../footage/a.mp4" } as const;
        edit(join(dir, "videos", name, "project.json"), [{ ...clip, from: 0, to: 2 }]);
        await edited(dir, name, name);
      }
      const page = await opened(s, ids[0] ?? "");
      await page.click("Keep this version", "#review-panel button");
      const dialog = `document.querySelector('[role="dialog"]')`;
      await page.until(`${dialog}?.querySelector('input[type="checkbox"]')`);
      const names = await page.eval<string[]>(
        `[...${dialog}.querySelectorAll("label")].map((l) => l.innerText.replace(/\\s+/g, " ").trim())`,
      );
      expect(names).toEqual(["Film", "Film calm New", "Film loud New"]);
      expect(await page.eval<string>(`${dialog}.innerText`)).not.toMatch(GIT_WORDS);
      await page.eval(`${dialog}.querySelectorAll('input[type="checkbox"]')[2].click()`);
      if (process.env.SHOT) await page.shot(process.env.SHOT);
      await page.until(
        `[...${dialog}.querySelectorAll("button")].some((b) => b.innerText === "Keep it" && !b.disabled)`,
      );
      await page.click("Keep it", '[role="dialog"] button');
      // Something is left out, so the thread isn't the video's current one, and can still be kept.
      await page.until(`${allText(PANEL)}.includes("isn't the video's current one yet")`);
      const has = (top: string, name: string) =>
        existsSync(join(top, "videos", name, "project.json"));
      expect(has(join(home, "Film"), "Film calm")).toBe(true);
      expect(has(join(home, "Film"), "Film loud")).toBe(false);
      expect(has(dir, "Film loud")).toBe(true);
      // Settling and deleting name what was left out.
      const said = `${dialog}.innerText`;
      await settle(page, "Thread 1");
      await page.until(`${dialog}`);
      expect(await page.eval<string>(said)).toContain("Left out so far: Film loud.");
      await page.click("Cancel", '[role="dialog"] button');
      await page.until(`!${dialog}`);
      await more(page, "Thread 1", "Delete");
      await page.until(`${dialog}?.innerText.includes("deleted with this thread: Film loud.")`);
      await page.click("Cancel", '[role="dialog"] button');
      await page.until(`!${dialog}`);
      // And it can still be kept: unticked at first only while there's something else to keep.
      await page.click("Keep this version", "#review-panel button");
      await page.until(`${dialog}?.querySelector('input[type="checkbox"]')`);
      expect(await page.eval<string>(said)).toContain("Left out before");
      await page.until(
        `[...${dialog}.querySelectorAll("button")].some((b) => b.innerText === "Keep it" && !b.disabled)`,
      );
      await page.click("Keep it", '[role="dialog"] button');
      await page.until(
        `${allText(PANEL)}.includes("This thread's edit is the video's current one.")`,
      );
      expect(has(join(home, "Film"), "Film loud")).toBe(true);
    }, 90_000);

    test("a video at the project's top is named and can be left out too (#1186)", async () => {
      const { s, ids, dirs, home } = await setup(1);
      const dir = dirs[0] ?? "";
      await edited(dir, "Hello");
      const { edit } = await import("../../../packages/timeline/src/index.ts");
      const { saveVersion } = await import("../../../packages/versions/src/index.ts");
      // A second video beside Film's project file, and one at the top, as in a folder added as it was.
      for (const [file, path] of [
        [join(dir, "short.json"), "footage/a.mp4"],
        [join(dir, "videos", "Film", "cut.json"), "../../footage/a.mp4"],
      ] as const) {
        edit(file, [{ op: "add", type: "clip", path, from: 0, to: 2 }]);
      }
      saveVersion(dir);
      const page = await opened(s, ids[0] ?? "");
      await page.click("Keep this version", "#review-panel button");
      const dialog = `document.querySelector('[role="dialog"]')`;
      await page.until(`${dialog}?.querySelector('input[type="checkbox"]')`);
      const names = await page.eval<string[]>(
        `[...${dialog}.querySelectorAll("label")].map((l) => l.innerText.replace(/\\s+/g, " ").trim())`,
      );
      expect(names).toEqual(["short New", "Film (cut), Film"]);
      await page.eval(`${dialog}.querySelectorAll('input[type="checkbox"]')[0].click()`);
      await page.until(
        `[...${dialog}.querySelectorAll("button")].some((b) => b.innerText === "Keep it" && !b.disabled)`,
      );
      await page.click("Keep it", '[role="dialog"] button');
      await page.until(`!${dialog}`);
      await page.until(`${allText(PANEL)}.includes("isn't the video's current one yet")`);
      expect(existsSync(join(home, "Film", "short.json"))).toBe(false);
      expect(existsSync(join(home, "Film", "videos", "Film", "cut.json"))).toBe(true);
    }, 90_000);

    test("going back shows the new version as soon as the server has it, not a second later", async () => {
      const { s, call, ids, dirs } = await setup(1);
      for (const text of ["One", "Two", "Three"]) await edited(dirs[0] ?? "", text);
      const page = await opened(s, ids[0] ?? "");
      await page.until(`${versionsIn(PANEL)} === 4`);
      await page.click("History", "#review-panel button");
      // Times, in the page, of each video ask and answer, and of the go back's answer.
      await page.eval(`(() => {
      window.heard = [];
      const real = window.fetch;
      window.fetch = async (...a) => {
        const path = new URL(String(a[0].url ?? a[0]), location.href).pathname;
        if (/\\/video$/.test(path)) heard.push(["ask", performance.now()]);
        const r = await real(...a);
        if (/\\/(video|back)$/.test(path)) heard.push([path.split("/").pop(), performance.now()]);
        return r;
      };
    })()`);
      // Something changes in the workspace, so the page has just fetched the video when the user goes back.
      await call(`/api/threads/${ids[0]}`, { title: "Renamed" });
      await page.until(`heard.some(([what]) => what === "video")`);
      await page.click(
        "Go back to this",
        `#review-panel [aria-label="History"] > li:nth-child(3) button`,
      );
      await page.until(`document.querySelector('[role="dialog"]')`);
      await page.eval(`new MutationObserver((_, me) => {
      if (${cards}.length < 5) return;
      window.shown = performance.now();
      me.disconnect();
    }).observe(${PANEL}, { childList: true, subtree: true })`);
      await page.click("Go back", '[role="dialog"] button');
      await page.until("window.shown");
      const back = await page.eval<number>(`heard.find(([what]) => what === "back")[1]`);
      const asks = await page.eval<number[]>(
        `heard.filter(([what, at]) => what === "ask" && at < window.shown).map(([, at]) => at)`,
      );
      expect((await listed(page))[0]).toStartWith("Went back to:");
      // The page asks again at once, not when the once-a-second limit allows it. How long the
      // server takes to answer isn't counted: a slow computer's answer took half a second.
      expect(Math.min(...asks.filter((at) => at >= back).map((at) => at - back))).toBeLessThan(250);
    }, 60_000);
  },
);
