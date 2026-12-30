import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { State, Thread } from "@mockingbird/wire";
import type { Running } from "../../daemon/src/workspace/server.ts";
import { buildPage, GIT_WORDS, launch, type Page, removeDir } from "./browser.ts";
import { many, STILL } from "./many-projects.ts";
import { DIALOG, press } from "./screens.ts";
import { servePage, shot } from "./serve.ts";

/** Giving room back on the page (#1362): sizes, "Delete all" and "Remove from the list". */

const root = realpathSync.native(mkdtempSync(join(tmpdir(), "web-space-")));
afterAll(() => removeDir(root));
const LIST = `document.querySelector('section[aria-label="Settled threads"]')`;
const MP4 = "\0\0\0\x0cftypdraf\0\0\0\x08moov";
const said = async (page: Page) => {
  await page.until(`${DIALOG} && !/Checking/.test(${DIALOG}.innerText)`, 30_000);
  const text = await page.eval<string>(`${DIALOG}.innerText`);
  expect(text).not.toMatch(GIT_WORDS);
  return text.replace(/\s+/g, " ");
};
const settledSays = (n: number) =>
  `document.querySelector('button[aria-label="Settled threads: ${n}"]')`;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("giving room back (integration)", () => {
  describe("on the real server", () => {
    let chrome: Awaited<ReturnType<typeof launch>>;
    let s: Running;
    let call: (path: string, body: unknown) => Promise<Record<string, string>>;
    let state: () => Promise<State>;
    let dirOf: (thread: string) => string;
    let pages: Page[] = [];
    beforeAll(async () => {
      const { startServer } = await import("../../daemon/src/workspace/server.ts");
      const { scripted } = await import("../../../packages/agents/src/index.ts");
      const { workspaceDb } = await import("../../daemon/src/workspace/projects.ts");
      const page = buildPage();
      chrome = await launch();
      const home = join(root, "home");
      process.env.MOCKINGBIRD_PROJECTS = join(root, "projects");
      s = await startServer({ home, port: 0, agents: [scripted()], page });
      const headers = { authorization: `Bearer ${s.token}`, "content-type": "application/json" };
      const at = `http://127.0.0.1:${s.port}`;
      call = async (path, body) => {
        const res = await fetch(at + path, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
        });
        expect(res.status).toBe(200);
        return (await res.json()) as Record<string, string>;
      };
      state = async () => (await (await fetch(`${at}/api/state`, { headers })).json()) as State;
      dirOf = (thread) => {
        const db = workspaceDb(home);
        const dir = db.thread(thread)?.dir ?? "";
        db.close();
        return dir;
      };
    });
    afterEach(async () => {
      for (const page of pages.splice(0)) await page.close();
      pages = [];
    });
    afterAll(async () => {
      await s?.stop();
      await chrome?.close();
    });

    const open = async (view = { width: 1280, height: 900 }) => {
      const page = await chrome.open("about:blank");
      pages.push(page);
      await page.view(view);
      await page.goto(s.url);
      await page.until(`document.documentElement.dataset.ready === "true"`);
      return page;
    };
    const change = async (dir: string, text: string) => {
      const { edit } = await import("../../../packages/timeline/src/index.ts");
      mkdirSync(join(dir, "videos", "Film"), { recursive: true });
      edit(join(dir, "videos", "Film", "project.json"), [
        { op: "add", type: "text", text, from: 0, to: 1 },
      ]);
    };
    /** A project in a folder of its own, beside a file of the user's, with threads called `titles`. */
    const project = async (drive: string, name: string, titles: string[]) => {
      const folder = join(root, drive, name);
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(root, drive, "notes.txt"), "the user's");
      await change(folder, "Start");
      const { project: id = "" } = await call("/api/projects", { folder });
      const threads: { id: string; dir: string }[] = [];
      for (const title of titles) {
        const { thread = "" } = await call(`/api/projects/${id}/threads`, {});
        await call(`/api/threads/${thread}`, { title });
        threads.push({ id: thread, dir: dirOf(thread) });
      }
      return { id, folder, threads };
    };

    test("Delete all takes the ten with nothing to lose, and leaves the edit, the one it can't check and one brought back", async () => {
      const titles = Array.from({ length: 12 }, (_, i) => `Take ${i + 1}`);
      const { threads } = await project("a", "Film", titles);
      const [edited, away, back] = [threads[5], threads[8], threads[2]] as [
        (typeof threads)[0],
        (typeof threads)[0],
        (typeof threads)[0],
      ];
      await change(edited.dir, "Never kept");
      for (const { id } of threads) await call(`/api/threads/${id}`, { archived: true });
      renameSync(away.dir, `${away.dir}-away`); // its versions are still in the project

      const page = await open();
      // The sizes are held back, to see that nothing moves when they come.
      await page.eval(`(() => {
        const real = window.fetch;
        window.fetch = async (...a) => {
          while (String(a[0]).endsWith("/size") && !window.go) await new Promise((r) => setTimeout(r, 20));
          return real(...a);
        };
      })()`);
      await press("Settled threads: 12")(page);
      await page.until(`${LIST}?.querySelectorAll("li").length === 12`);
      const places = () =>
        page.eval<string>(
          `JSON.stringify([...${LIST}.querySelectorAll("li, button")].map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; }))`,
        );
      const before = await places();
      await page.eval("window.go = true");
      await page.until(`${LIST}.innerText.includes("in all")`);
      expect(await places()).toBe(before);
      const list = await page.eval<string>(`${LIST}.innerText`);
      expect(list).toMatch(/^Up to [\d.]+ [KMG]B in all/);
      // One whose folder is away has none to say.
      expect(list.match(/up to [\d.]+ [KMG]B/g)?.length).toBe(11);
      await shot(page, "real-settled");

      await press("Delete all settled threads")(page);
      const question = await said(page);
      await shot(page, "real-delete-all");
      expect(question).toContain("Delete 10 settled threads?");
      expect(question).toContain(
        "Their conversations, versions and previews go for good. 2 more hold videos, edits or files that aren't in the project, or couldn't be checked. Delete those one at a time.",
      );
      // While the question is open, one is brought back in another window.
      await call(`/api/threads/${back.id}`, { archived: false });
      page.expectError(/409/);
      await page.click("Delete", '[role="dialog"] button');
      await page.until(`!${DIALOG}`, 60_000);
      expect(
        await page.eval<string>(`document.querySelector('main [role="status"]').innerText`),
      ).toBe(`Deleted 9 of 10 threads. "Take 3" wasn't deleted. It isn't settled any more.`);
      await shot(page, "real-left");
      const left = (await state()).projects[0]?.threads.map((t) => t.id).sort();
      expect(left).toEqual([edited.id, away.id, back.id].sort());
      expect(
        threads
          .filter((t) => existsSync(t.dir))
          .map((t) => t.id)
          .sort(),
      ).toEqual([edited.id, back.id].sort());

      // With only those two there's nothing to delete together, and it says so.
      await page.until(settledSays(2));
      await press("Delete all settled threads")(page);
      const none = await said(page);
      expect(none).toContain("None of these can be deleted together");
      expect(none).toContain("All 2 hold videos, edits or files");
      expect(
        await page.eval<number>(
          `[...document.querySelectorAll('[role="dialog"] button')].filter((b) => b.innerText === "Delete").length`,
        ),
      ).toBe(0);
      renameSync(`${away.dir}-away`, away.dir);
    }, 120_000);

    test("a project whose folder was deleted can be taken off the list, and one whose drive is out can't", async () => {
      const gone = await project("b", "Harbour", ["Short", "Long"]);
      const solo = await project("c", "Solo", ["Only"]);
      const out = await project("drive", "Wedding", ["Speeches"]);
      const [one] = gone.threads as [(typeof gone.threads)[0]];
      writeFileSync(join(one.dir, "videos", "Film", "project-render-1.mp4"), MP4);
      for (const { folder } of [gone, solo]) rmSync(folder, { recursive: true });
      renameSync(join(root, "drive"), join(root, "unplugged"));

      const page = await open();
      const box = `document.querySelector('#sidebar [role="alert"]')`;
      expect(await page.eval<string>(`${box}.innerText`)).toContain(
        "If one is on a drive, connect the drive.",
      );
      const removes = () =>
        page.eval<string[]>(
          `[...document.querySelectorAll('button[aria-label^="Remove from the list"]')].map((b) => b.ariaLabel)`,
        );
      const [harbour, alone] = ["Harbour", "Solo"].map((name) => `Remove from the list: ${name}`);
      expect((await removes()).sort()).toEqual([harbour, alone]);
      await shot(page, "real-missing");
      await press("Remove from the list: Solo")(page);
      const single = await said(page);
      expect(single).toContain("Removing it deletes its thread and its conversation for good.");
      expect(single).toContain("Every edit, video and file in it goes too, and may be nowhere");
      await page.click("Cancel", '[role="dialog"] button');
      await page.until(`!${DIALOG}`);
      await press("Remove from the list: Harbour")(page);
      const question = await said(page);
      await shot(page, "real-remove");
      expect(question).toContain(
        "Its folder isn't where it was. If you moved it, open it from its new place instead. Removing it deletes its 2 threads and their conversations for good.",
      );
      expect(question).toContain("Every edit, video and file in them goes too");
      expect(question).toContain("videos/Film/project-render-1.mp4");
      expect(question).toContain("Short");
      await page.click("Remove", '[role="dialog"] button');
      await page.until(`!${DIALOG} && !${box}.innerText.includes("Harbour")`);
      expect(existsSync(one.dir)).toBe(false);
      const left = (await state()).projects.map((p) => p.id);
      expect(left).not.toContain(gone.id);
      expect(left).toContain(out.id);
      expect(existsSync(out.threads[0]?.dir ?? "")).toBe(true);
      expect(await removes()).toEqual([alone]);
    }, 90_000);
  });

  describe("on the fake", () => {
    let served: Awaited<ReturnType<typeof servePage>>;
    beforeAll(async () => {
      served = await servePage();
    });
    afterAll(() => served?.close());
    const open = async (width: number, height: number, at: string) => {
      const page = await served.chrome.open("about:blank");
      await page.view({ width, height });
      await page.goto(`http://127.0.0.1:${served.server.port}/?fake${at}`);
      await page.until(`document.documentElement.dataset.ready === "true"`);
      return page;
    };
    /** Presses the button named `name` as the keyboard does, so it's what has the keyboard as a dialog opens. */
    const key = (page: Page, name: string) =>
      page.eval(
        `(() => { const b = [...document.querySelectorAll("button")].find((b) => b.ariaLabel?.startsWith(${JSON.stringify(name)}) && b.offsetParent); b.focus(); b.click(); })()`,
      );
    const has = (selector: string) =>
      `document.activeElement?.matches(${JSON.stringify(selector)})`;

    test("the keyboard has somewhere to go after each delete, and the count is read out", async () => {
      const page = await open(1280, 900, "&missing#t2");
      const settled = '[aria-label^="Settled threads:"]';
      await key(page, "Settled threads");
      await page.until(`${LIST}?.querySelectorAll("li").length === 2`);
      await key(page, "Delete all settled threads");
      await said(page);
      expect(await page.eval(`${DIALOG}.querySelector("[aria-live]").textContent`)).toBe(
        "Delete 1 settled thread? Its conversation, versions and previews go for good. 1 more holds videos, edits or files that aren't in the project. Delete that one by itself.",
      );
      await page.click("Delete", '[role="dialog"] button');
      // The button it was opened with goes with the one it deleted, then the last one's own does.
      await page.until(`!${DIALOG} && ${has(settled)}`);
      await key(page, "Delete ");
      await said(page);
      await page.click("Delete", '[role="dialog"] button');
      await page.until(`!${DIALOG} && ${has(settled)}`);
      await key(page, "Remove from the list: Harbour walk");
      await said(page);
      await page.click("Remove", '[role="dialog"] button');
      await page.until(`!${DIALOG} && ${has("[data-new-thread]")}`);
      await page.close();
    }, 30_000);

    test("a long name stays in its box on a phone", async () => {
      const page = await open(390, 844, "&missing#t2");
      await key(page, "Show projects");
      await key(page, "Remove from the list: Harbour walk");
      await said(page);
      const over = await page.eval<number>(`(() => {
        const long = "Harbour_walk_at_dawn_".repeat(12);
        const names = [...${DIALOG}.querySelectorAll("h2, li span:not(:has(span))")];
        // All but the sizes, which are never long.
        for (const e of names.filter((e) => !/^[\\d.]+ .?B$/.test(e.textContent))) e.textContent = long;
        const edge = ${DIALOG}.getBoundingClientRect().right;
        return Math.max(...[...${DIALOG}.querySelectorAll("h2, ul, li, li span")].map((e) => e.getBoundingClientRect().right - edge));
      })()`);
      expect(over).toBeLessThan(0);
      await page.close();
    }, 30_000);
  });

  test("200 settled threads are asked about a few at a time, the page answers meanwhile, and shutting the question or losing the connection stops it", async () => {
    const state = many();
    const [first] = state.projects;
    const settled = Array.from(
      { length: 200 },
      (_, i): Thread => ({
        ...(first?.threads[0] as Thread),
        id: `old-${i}`,
        title: `Old ${i}`,
        archived: true,
        updatedAt: i,
      }),
    );
    first?.threads.push(...settled);
    const now = { size: 0, stays: 0 };
    const most = { size: 0, stays: 0 };
    const count = { size: 0, stays: 0 };
    const served = await servePage(async (req) => {
      const { pathname } = new URL(req.url);
      if (!pathname.startsWith("/api/")) return;
      if (pathname === "/api/state") return Response.json(state);
      if (pathname === "/api/prefs") return Response.json({});
      const what = pathname.endsWith("/size") ? "size" : pathname.endsWith("/stays") && "stays";
      if (!what) return Response.json({ error: "Not here." }, { status: 404 });
      count[what]++;
      most[what] = Math.max(most[what], ++now[what]);
      await Bun.sleep(what === "size" ? 2 : 10);
      now[what]--;
      return Response.json(what === "size" ? { bytes: 5_000_000 } : { files: [], safe: true });
    });
    try {
      const page = await served.chrome.open("about:blank");
      page.allowError(/404|Not here/);
      await page.first(STILL);
      await page.view({ width: 1280, height: 900 });
      await page.goto(`http://127.0.0.1:${served.server.port}/`);
      await page.until(`document.documentElement.dataset.ready === "true"`);
      await press("Settled threads")(page);
      await page.until(`${LIST}?.innerText.includes("Up to 1.0 GB in all")`, 20_000);
      expect(count.size).toBe(200 + 1); // and the one that was there
      // The longest the page goes without drawing while it's asked.
      await page.eval(`(() => {
        let last = performance.now();
        window.longest = 0;
        const tick = (t) => { window.longest = Math.max(window.longest, t - last); last = t; requestAnimationFrame(tick); };
        requestAnimationFrame((t) => { last = t; tick(t); });
      })()`);
      await press("Delete all settled threads")(page);
      await page.until(`${DIALOG}?.innerText.includes("Checking what they hold")`);
      await page.click("Cancel", '[role="dialog"] button');
      await page.until(`!${DIALOG}`);
      const stopped = count.stays;
      await Bun.sleep(300);
      expect(count.stays - stopped).toBeLessThanOrEqual(1);
      expect(count.stays).toBeLessThan(201);
      await press("Delete all settled threads")(page);
      expect(await said(page)).toContain("Delete 201 settled threads?");
      expect(most.size).toBeLessThanOrEqual(3);
      expect(most.stays).toBeLessThanOrEqual(1 + 1); // the last one of the first question
      const longest = await page.eval<number>("window.longest");
      if (process.env.MOCKINGBIRD_SHOTS) console.log(`longest without drawing: ${longest} ms`);
      expect(longest).toBeLessThan(1000);
      // The connection goes after two: it asks for no more, and says how far it got.
      await page.eval(`(() => {
        const real = window.fetch;
        window.asked = 0;
        window.fetch = async (...a) => {
          if (!String(a[0]).endsWith("/delete")) return real(...a);
          if (++window.asked > 2) throw new TypeError("no connection");
          return Response.json({});
        };
      })()`);
      await page.click("Delete", '[role="dialog"] button');
      await page.until(`!${DIALOG}`);
      expect(
        await page.eval<string>(`document.querySelector('main [role="status"]').innerText`),
      ).toStartWith("Deleted 2 of 201 threads. mockingbird isn't running.");
      expect(await page.eval<number>("window.asked")).toBe(3);
    } finally {
      await served.close();
    }
  }, 60_000);
});
