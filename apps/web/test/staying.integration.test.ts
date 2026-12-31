import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  truncateSync,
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
 * What the Keep and Delete dialogs say of files that stay in the thread (#1070, #1095), what Review
 * says of a video the project has another edit of (#1048), and what the page does with a thread that's
 * deleted while it's open, on the real server in the pinned headless Chrome. With MOCKINGBIRD_SHOTS set
 * to a folder, it saves a picture of each dialog there.
 */

const root = realpathSync.native(mkdtempSync(join(tmpdir(), "web-staying-")));
afterAll(() => removeDir(root));
const DIALOG = `document.querySelector('[role="dialog"]')`;
const shot = async (page: Page, name: string) => {
  const to = process.env.MOCKINGBIRD_SHOTS;
  if (to) await page.shot(join(to, `${name}.png`));
};

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "what stays in a thread (integration)",
  () => {
    let chrome: Awaited<ReturnType<typeof launch>>;
    let s: Running;
    let made: { id: string; dir: string }[];
    let folder: string;
    let project = "";
    let call: (path: string, body: unknown) => Promise<Record<string, string>>;
    beforeAll(async () => {
      const { startServer } = await import("../../daemon/src/workspace/server.ts");
      const { scripted } = await import("../../../packages/agents/src/index.ts");
      const { workspaceDb } = await import("../../daemon/src/workspace/projects.ts");
      const dist = buildPage();
      chrome = await launch();
      const home = mkdtempSync(join(root, "home-"));
      process.env.MOCKINGBIRD_PROJECTS = join(home, "projects");
      const draft = () => ({ done: new Promise<void>(() => {}), stop() {} });
      s = await startServer({ home, port: 0, agents: [scripted()], page: dist, draft });
      call = async (path, body) => {
        const res = await fetch(`http://127.0.0.1:${s.port}${path}`, {
          method: "POST",
          headers: { authorization: `Bearer ${s.token}`, "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        expect(res.status).toBe(200);
        return (await res.json()) as Record<string, string>;
      };
      folder = join(home, "Shop films");
      for (const name of ["Intro", "Teaser"]) await says(folder, name, "Start");
      ({ project = "" } = await call("/api/projects", { folder }));
      const db = workspaceDb(home);
      made = [];
      for (const title of ["Warm opening", "Quick cut"]) {
        const { thread: id = "" } = await call(`/api/projects/${project}/threads`, {});
        await call(`/api/threads/${id}`, { title });
        made.push({ id, dir: db.thread(id)?.dir ?? "" });
      }
      db.close();
    });
    afterAll(async () => {
      await s?.stop();
      await chrome?.close();
    });

    const film = (dir: string, video: string, name: string) => join(dir, "videos", video, name);
    async function says(dir: string, video: string, text: string) {
      const { edit } = await import("../../../packages/timeline/src/index.ts");
      mkdirSync(join(dir, "videos", video), { recursive: true });
      edit(film(dir, video, "project.json"), [{ op: "add", type: "text", text, from: 0, to: 1 }]);
    }
    const big = (path: string, bytes: number) => {
      writeFileSync(path, "");
      truncateSync(path, bytes);
    };
    const opened = async (id: string) => {
      const page = await chrome.open(`${s.url}#${id}`);
      await page.until(`document.documentElement.dataset.ready === "true"`);
      await page.click("Tabs", "header button");
      await startChanges(page);
      await page.until(`${versionsIn(`document.querySelector("#review-panel")`)} > 0`);
      return page;
    };
    const asked = async (page: Page) => {
      await page.until(`${DIALOG} && !${DIALOG}.innerText.includes("Checking")`);
      const text = await page.eval<string>(`${DIALOG}.innerText`);
      expect(text).not.toMatch(GIT_WORDS);
      return text.replace(/\s+/g, " ");
    };
    const deleting = async (page: Page, title: string) => {
      const at = await page.eval<{ x: number; y: number }>(
        `(() => { const r = document.querySelector('button[aria-label="More for ${title}"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
      );
      await page.mouse("down", at.x, at.y);
      await page.mouse("up", at.x, at.y);
      await page.click("Delete", '[role="menuitem"]');
    };

    test("both dialogs name the files with their sizes, keep and delete still work, and Changes names the other video", async () => {
      const [one, two] = made as [(typeof made)[0], (typeof made)[0]];
      await says(one.dir, "Intro", "Warm");
      // A page in a folder no version holds a file of, and seven files too big for one.
      mkdirSync(film(one.dir, "Intro", ".drafts"));
      writeFileSync(film(one.dir, "Intro", ".drafts/logo.png"), "x".repeat(24_000));
      writeFileSync(film(one.dir, "Intro", "title.html"), '<img src=".drafts/logo.png">');
      big(film(one.dir, "Intro", "shop-front.blend"), 48_200_000);
      for (let n = 1; n <= 6; n++)
        big(film(one.dir, "Intro", `street ${n}.blend`), 6_000_000 + n * 1e5);
      const { saveVersion } = await import("../../../packages/versions/src/index.ts");
      saveVersion(one.dir);

      const page = await opened(one.id);
      await page.click("Keep this version", "#review-panel button");
      const keep = await asked(page);
      await shot(page, "keep");
      expect(keep).toContain("These files stay in this thread.");
      expect(keep).toContain("videos/Intro/shop-front.blend 48 MB");
      expect(keep).toContain("street 6.blend 6.6 MB");
      expect(keep).toContain("and 3 more");
      expect(keep).not.toContain("street 1.blend");
      await page.click("Keep it", '[role="dialog"] button');
      await page.until(
        `${allText("document.querySelector('#review-panel')")}.includes("the video's current one")`,
      );
      expect(existsSync(film(folder, "Intro", "title.html"))).toBe(true);
      expect(existsSync(film(folder, "Intro", "shop-front.blend"))).toBe(false);

      // The other thread changes that video after it, and this one changes another.
      await says(two.dir, "Intro", "Quick");
      saveVersion(two.dir);
      await call(`/api/threads/${two.id}/keep`, {});
      await says(one.dir, "Teaser", "Soon");
      saveVersion(one.dir);
      await page.eval("window.old = true; location.reload()");
      await page.until(`!window.old && document.documentElement.dataset.ready === "true"`);
      await startChanges(page);
      await page.until(
        `${allText('document.querySelector("#review-panel")')}.includes("another edit of Intro")`,
      );
      const review = await page.eval<string>(allText('document.querySelector("#review-panel")'));
      expect(review).toContain(
        "The project has another edit of Intro, so keeping leaves that as it is.",
      );
      expect(review).not.toContain("replaces it");
      expect(review).not.toMatch(GIT_WORDS);
      await page.click("Tabs", "header button");
      await page.click("Changes", '#review-panel [role="tab"]');
      await shot(page, "review");

      await deleting(page, "Warm opening");
      const gone = await asked(page);
      await shot(page, "delete");
      expect(gone).toContain("These files are only in this thread, and are deleted with it:");
      expect(gone).toContain("shop-front.blend 48 MB");
      expect(gone).toContain("and 3 more"); // the page's picture too, though the project has moved on
      await page.click("Delete", '[role="dialog"] button');
      await page.until(`!${DIALOG}`);
      expect(existsSync(one.dir)).toBe(false);

      // Nothing stays in the other: its dialog has no list. A check that fails is said, and isn't in the way.
      await page.eval(`location.hash = ${JSON.stringify(two.id)}`);
      await deleting(page, "Quick cut");
      expect(await asked(page)).not.toContain("only in this thread");
      await page.click("Cancel", '[role="dialog"] button');
      await page.until(`!${DIALOG}`);
      await page.eval(`(() => {
      const real = window.fetch;
      window.fetch = (...a) => String(a[0]).includes("/stays") ? Promise.resolve(Response.json({ error: "It took too long." }, { status: 503 })) : real(...a);
    })()`);
      await deleting(page, "Quick cut");
      const failed = await asked(page);
      await shot(page, "failed");
      expect(failed).toContain(
        "mockingbird couldn't check for files that exist only in this thread. It took too long.",
      );
      await page.click("Delete", '[role="dialog"] button');
      await page.until(`!${DIALOG}`);
    }, 90_000);

    test("a thread deleted in another window closes here, and nothing more is asked of it", async () => {
      const { thread: id = "" } = await call(`/api/projects/${project}/threads`, {});
      const page = await opened(id);
      await page.eval(`(() => {
      const real = window.fetch;
      window.asked = [];
      window.last = performance.now();
      window.fetch = (...a) => {
        window.asked.push(String(a[0]));
        window.last = performance.now();
        return real(...a);
      };
    })()`);
      // Its video is asked for once a second at most: past that, nothing holds the next ask back.
      await page.until("performance.now() - window.last > 1100");
      const before = await page.eval<number>("window.asked.length");
      await call(`/api/threads/${id}/delete`, {});
      await page.until(`!document.querySelector("#review-panel")`);
      const after = `new Promise((done) => setTimeout(() => done(window.asked.slice(${before})), 100))`;
      expect((await page.eval<string[]>(after)).filter((to) => to.includes(id))).toEqual([]);
    }, 30_000);
  },
);
