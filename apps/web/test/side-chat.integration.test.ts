import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Script } from "../../../packages/agents/src/index.ts";
import {
  buildPage,
  GIT_WORDS,
  launch,
  openIn,
  type Page,
  pickIn,
  removeDir,
  sideShows,
} from "./browser.ts";
import { CHAT, MENU, NEW, newChat, openMenu } from "./chat-page.ts";

/**
 * Side chats (#540, #664) against the real workspace server and the scripted
 * agent: any number, all in the side panel's Side chat tab; two answer at once
 * while the open thread's agent works; one waiting on an answer and not on
 * screen marks the tab, or the side panel's icon while it's shut; and both are
 * back after the engine restarts on the same home; below 1024 px, where the
 * side panel's icon is hidden, the Tabs switch carries the mark instead (#677).
 * With MOCKINGBIRD_SHOTS set to a folder, it saves stills of a chat, the menu
 * and the mark. What the tab does by itself is in chat-tab.integration.test.ts.
 */

const root = mkdtempSync(join(tmpdir(), "web-side-"));
afterAll(() => removeDir(root));

/** "Render it" and "Ask me" wait on the user, so their agent stays at work. */
const script: Script = function* (turn, _n, answers) {
  if (turn.text === "Render it" || turn.text === "Ask me") {
    yield {
      type: "question",
      id: "q1",
      title: `Go ahead with ${turn.text}?`,
      tool: "render",
      input: {},
    };
    yield { type: "text", id: "t1", delta: answers[0]?.allow ? "Went ahead." : "Left it." };
    return;
  }
  yield { type: "text", id: "t1", delta: `Side answer: ${turn.text}` };
};

const PANEL = `document.querySelector('#review-panel > [role="tabpanel"]:not([hidden])')`;
const MAIN = `document.querySelector('main [role="log"]')`;
/** The Side chat tab as it's read out, with its mark. */
const TAB = `document.querySelector("#side-tab-chat").textContent`;
const ICON = `document.querySelector('[aria-controls="review-panel"]:not([role])').getAttribute("aria-label")`;
const LOADED = `document.querySelector('#review-panel section[aria-label="Video"]') && !document.querySelector("#review-panel .skeleton")`;
/** The narrow layout's two switches, by their words. */
const SWITCH = (name: string) =>
  `[...document.querySelectorAll("fieldset button")].find((b) => b.textContent.trim().startsWith("${name}"))`;
/** A still in Mocha and in Latte, `<name>-mocha.png` and `<name>-latte.png`. */
const shot = async (page: Page, name: string) => {
  const to = process.env.MOCKINGBIRD_SHOTS;
  if (!to) return;
  mkdirSync(to, { recursive: true });
  const was = await page.eval<string>("document.documentElement.dataset.theme");
  for (const theme of ["mocha", "latte"]) {
    await page.eval(`document.documentElement.dataset.theme = "${theme}"`);
    await Bun.sleep(300);
    await page.shot(join(to, `${name}-${theme}.png`));
  }
  await page.eval(`document.documentElement.dataset.theme = "${was}"`);
};

/** A new side chat, and a message sent in it, which names it. */
async function chat(page: Page, text: string) {
  await page.until(LOADED);
  await sideShows(page, "Side chat");
  await newChat(page);
  await page.type("#side-chat #side-message", text);
  await page.click("Send", "#side-chat section button");
  await page.until(`${CHAT} === ${JSON.stringify(text)}`);
}

async function serve(home: string) {
  process.env.MOCKINGBIRD_PROJECTS = join(root, "projects");
  const { startServer } = await import("../../daemon/src/workspace/server.ts");
  const { scripted } = await import("../../../packages/agents/src/index.ts");
  return startServer({ home, agents: [scripted(script)], page: buildPage() });
}

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("side chats (integration)", () => {
  test("two answer at once, one waits in the menu, and both are back after a restart", async () => {
    const home = join(root, "home");
    let server = await serve(home);
    const chrome = await launch();
    try {
      const page = await chrome.open("about:blank");
      await page.view({ width: 1440, height: 900 });
      await page.goto(server.url);
      await page.until(`document.documentElement.dataset.ready === "true"`);
      await page.click("New project");
      await page.type('[role="dialog"] input', "Side film");
      await page.click("Create", '[role="dialog"] button');
      await page.until(`document.querySelector("#side-tabs")`);

      // The open thread's agent is busy, waiting on its question.
      await page.type("#message", "Render it");
      await page.click("Send");
      await page.until(`${MAIN}?.innerText.includes("Go ahead with Render it?")`);

      // The first chat asks too, so it's still at work when the second answers.
      await chat(page, "Ask me");
      await page.until(`${PANEL}.innerText.includes("Go ahead with Ask me?")`);
      await chat(page, "What next?");
      await page.until(`${PANEL}.innerText.includes("Side answer: What next?")`);
      expect(await page.eval<string>(`${MAIN}.innerText`)).not.toContain("Side answer");
      // The waiting one isn't on screen, so the tab is marked.
      expect(await page.eval<string>(TAB)).toBe("Side chat needs you");
      const state = async () =>
        page.eval<{ id: string; title: string; running: boolean }[]>(
          `(async () => (await (await fetch("/api/state")).json()).projects[0].threads.filter((t) => t.side))()`,
        );
      expect((await state()).find((t) => t.title === "Ask me")?.running).toBe(true);
      // The side panel shut, its icon says so.
      expect(await page.eval<string>(ICON)).toBe("Side panel");
      await page.eval(`document.querySelector('button[aria-label="Side panel"]').click()`);
      await page.until(`${ICON} === "Side panel, a side chat needs you"`);
      await page.eval(`document.querySelector('[aria-label^="Side panel, "]').click()`);
      await page.until(`${ICON} === "Side panel"`);

      await openMenu(page);
      const list = await page.eval<string[]>(
        `[...document.querySelectorAll('[role="menuitemradio"]')].map((m) => m.textContent.trim())`,
      );
      expect(list).toEqual(["What next?", "Ask me needs you"]);
      expect(
        await page.eval<string>(`document.querySelector('[role="menu"]').innerText`),
      ).toContain("use your plan faster");
      await shot(page, "side-chats-menu");
      await page.key("Escape");
      await page.until(`!document.querySelector('[role="menu"]')`);
      await pickIn(page, MENU, "Ask me");
      await page.until(`${PANEL}?.innerText.includes("Go ahead with Ask me?")`);
      expect(await page.eval<string>(TAB)).toBe("Side chat");
      expect(await page.eval<string>(ICON)).toBe("Side panel");
      await shot(page, "side-chats-needs-you");
      await page.click(
        "Allow",
        `#review-panel > [role="tabpanel"]:not([hidden]) section[aria-label="A question for you"] button`,
      );
      await page.until(`${PANEL}.innerText.includes("Went ahead.")`);
      expect(await page.eval<string>("document.body.innerText")).not.toMatch(GIT_WORDS);

      // Neither is in the thread list.
      const list2 = await page.eval<string>(`document.querySelector("#sidebar").innerText`);
      expect(list2).not.toContain("What next?");

      // The engine restarts on the same home: both chats are there with what they said.
      // Which one shows is saved to the engine a moment after it changes.
      const ask = (await state()).find((t) => t.title === "Ask me")?.id ?? "";
      const kept = `(async () => JSON.stringify((await (await fetch("/api/prefs")).json())["layout.chats"] ?? {}).includes("${ask}"))()`;
      for (let i = 0; i < 50 && !(await page.eval<boolean>(kept)); i++) await Bun.sleep(100);
      expect(await page.eval<boolean>(kept)).toBe(true);
      await server.stop();
      server = await serve(home);
      await page.goto(server.url);
      await page.until(`document.documentElement.dataset.ready === "true"`);
      await page.until(`document.querySelector("#side-tabs")`);
      const back = await state();
      expect(back.map((t) => t.title).sort()).toEqual(["Ask me", "What next?"]);
      // The one that showed still does.
      await page.until(`${PANEL}?.innerText.includes("Went ahead.")`);
      await pickIn(page, MENU, "What next?");
      await page.until(`${PANEL}?.innerText.includes("Side answer: What next?")`);
    } finally {
      await chrome.close();
      await server.stop();
    }
  }, 90_000);

  test("a message whose send fails while another chat shows is back when its own does (#675)", async () => {
    const server = await serve(join(root, "home-move"));
    const chrome = await launch();
    try {
      const page = await chrome.open("about:blank");
      await page.view({ width: 1440, height: 900 });
      await page.goto(server.url);
      await page.until(`document.documentElement.dataset.ready === "true"`);
      await page.click("New project");
      await page.type('[role="dialog"] input', "Move film");
      await page.click("Create", '[role="dialog"] button');
      await page.until(`document.body.innerText.includes("What should we do with your video?")`);
      await page.until(`document.querySelector("#side-tabs")`);
      await chat(page, "Other");
      await page.until(`${PANEL}.innerText.includes("Side answer: Other")`);
      await page.click("New chat", NEW);
      await page.until(`${CHAT} === "New chat"`);
      // The send fails, but only after another chat shows.
      await page.eval(`(() => {
        const real = window.fetch;
        window.fetch = (url, o) =>
          String(url).endsWith("/send")
            ? new Promise((_, no) => setTimeout(() => no(new TypeError("Failed to fetch")), 1500))
            : real(url, o);
      })()`);
      await page.type(`#review-panel > [role="tabpanel"]:not([hidden]) #side-message`, "Keep me");
      await page.click("Send", '#review-panel > [role="tabpanel"]:not([hidden]) section button');
      await pickIn(page, MENU, "Other");
      await page.until(`document.querySelector("#side-message")?.value === ""`);
      await Bun.sleep(1600);
      await pickIn(page, MENU, "New chat");
      await page.until(`document.querySelector("#side-message")?.value === "Keep me"`, 5000);
    } finally {
      await chrome.close();
      await server.stop();
    }
  }, 60_000);

  test("a side chat that couldn't be made says so, shows none, and New chat makes it next time", async () => {
    const server = await serve(join(root, "home-retry"));
    const chrome = await launch();
    try {
      const page = await chrome.open("about:blank");
      await page.view({ width: 1440, height: 900 });
      await page.goto(server.url);
      await page.until(`document.documentElement.dataset.ready === "true"`);
      await page.click("New project");
      await page.type('[role="dialog"] input', "Retry film");
      await page.click("Create", '[role="dialog"] button');
      await page.until(`document.querySelector("#side-tabs")`);
      await page.until(LOADED);
      // The first ask to make a side chat fails, as a server that's away would.
      await page.eval(`(() => {
        const real = window.fetch;
        window.fetch = (url, o) => {
          if (!window.failedOnce && String(url).endsWith("/threads") && String(o?.body).includes('"side":true')) {
            window.failedOnce = true;
            return Promise.reject(new TypeError("Failed to fetch"));
          }
          return real(url, o);
        };
      })()`);
      await sideShows(page, "Side chat");
      await page.click("New chat", NEW);
      await page.until(`document.querySelector('main [role="alert"]')`);
      expect(await page.eval<boolean>("window.failedOnce")).toBe(true);
      expect(await page.eval<string>(`${PANEL}.innerText`)).toContain("No side chats yet");
      await page.click("New chat", NEW);
      await page.until(`${CHAT} === "New chat" && ${PANEL}.querySelector("#side-message")`);
    } finally {
      await chrome.close();
      await server.stop();
    }
  }, 60_000);

  test("two side chats made before either is listed are both in the menu, and both can be deleted", async () => {
    const server = await serve(join(root, "home-two"));
    const chrome = await launch();
    try {
      const page = await chrome.open("about:blank");
      await page.view({ width: 1440, height: 900 });
      await page.goto(server.url);
      await page.until(`document.documentElement.dataset.ready === "true"`);
      await page.click("New project");
      await page.type('[role="dialog"] input', "Two film");
      await page.click("Create", '[role="dialog"] button');
      await page.until(`document.querySelector("#side-tabs")`);
      await page.until(LOADED);
      // Both answers are held until both were asked, then arrive together.
      await page.eval(`(() => {
        const real = window.fetch;
        let asked = 0;
        let release;
        const both = new Promise((r) => (release = r));
        window.fetch = async (url, o) => {
          const r = await real(url, o);
          if (!(String(url).endsWith("/threads") && String(o?.body).includes('"side":true'))) return r;
          if (++asked === 2) release();
          await both;
          return r;
        };
      })()`);
      await sideShows(page, "Side chat");
      for (let i = 0; i < 2; i++) await page.click("New chat", NEW);
      await page.until(CHAT);
      await openMenu(page);
      const names = `[...document.querySelectorAll('[role="menuitemradio"]')].map((m) => m.textContent.trim()).sort().join()`;
      await page.until(`${names} === "New chat,New chat 2"`);
      await page.key("Escape");
      await page.until(`!document.querySelector('[role="menu"]')`);

      // Both deleted: the server says the last is gone before its dialog has shut, and the keyboard
      // is on New chat all the same.
      for (const name of ["New chat 2", "New chat"]) {
        await pickIn(page, MENU, `Delete ${name}`);
        await page.until(
          `[...document.querySelectorAll('[role="dialog"] button')].some((b) => b.innerText === "Delete" && !b.disabled)`,
        );
        await page.click("Delete", '[role="dialog"] button');
        await page.until(`!document.querySelector('[role="dialog"]')`);
      }
      await page.until(`${PANEL}.innerText.includes("No side chats yet")`);
      await page.until(`document.activeElement.textContent.trim() === "New chat"`);

      // Two made in another window while Video shows here: the tab, out of sight, keeps neither as
      // the one to show, so it opens on the latest.
      await sideShows(page, "Video");
      const listed = `fetch("/api/state").then((r) => r.json()).then((s) => s.projects[0])`;
      for (const title of ["Theirs", "Theirs, later"]) {
        await page.eval(
          `${listed}.then((p) => fetch("/api/projects/" + encodeURIComponent(p.id) + "/threads", { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(JSON.stringify({ side: true, title }))} })).then((r) => { if (!r.ok) throw new Error(String(r.status)); })`,
        );
        await Bun.sleep(300); // the page hears of it and draws
      }
      await sideShows(page, "Side chat");
      await page.until(CHAT);
      expect(await page.eval<string>(CHAT)).toBe("Theirs, later");
    } finally {
      await chrome.close();
      await server.stop();
    }
  }, 60_000);

  test("below 1024 px the Tabs switch is marked while a side chat waits and isn't showing (#677)", async () => {
    const server = await serve(join(root, "home-narrow"));
    const chrome = await launch();
    try {
      const page = await chrome.open("about:blank");
      await page.view({ width: 800, height: 900 });
      await page.goto(server.url);
      await page.until(`document.documentElement.dataset.ready === "true"`);
      await page.click("New project");
      await page.type('[role="dialog"] input', "Narrow film");
      await page.click("Create", '[role="dialog"] button');
      await page.until(`${SWITCH("Tabs")}`);
      const label = `${SWITCH("Tabs")}.getAttribute("aria-label")`;
      expect(await page.eval<string | null>(label)).toBeNull();
      await page.eval(`${SWITCH("Tabs")}.click()`);
      await page.until(`document.querySelector("#side-tabs")`);
      await chat(page, "Ask me");
      await page.until(`${PANEL}.innerText.includes("Go ahead with Ask me?")`);
      // It's the one showing.
      expect(await page.eval<string | null>(label)).toBeNull();
      // Back on the conversation, nothing else on screen says a chat waits.
      await page.eval(`${SWITCH("Conversation")}.click()`);
      await page.until(`${label} === "Tabs, a side chat needs you"`);
      expect(await page.eval<boolean>(`${SWITCH("Tabs")}.textContent.includes("needs you")`)).toBe(
        true,
      );
      await shot(page, "narrow-needs-you");
      // On Tabs with another tab picked, Side chat holds the mark and the switch still says so.
      await page.eval(`${SWITCH("Tabs")}.click()`);
      await page.until(`${label} === null`);
      await page.click("Video", '#side-tabs [role="tab"]');
      await page.until(`${label} === "Tabs, a side chat needs you"`);
      await sideShows(page, "Side chat");
      await page.until(`${label} === null`);
      await page.click(
        "Allow",
        `#review-panel > [role="tabpanel"]:not([hidden]) section[aria-label="A question for you"] button`,
      );
      await page.until(`${PANEL}.innerText.includes("Went ahead.")`);
      await page.eval(`${SWITCH("Conversation")}.click()`);
      await page.until(`${label} === null`);
      expect(await page.eval<string>("document.body.innerText")).not.toMatch(GIT_WORDS);
    } finally {
      await chrome.close();
      await server.stop();
    }
  }, 60_000);

  test("what's typed, a double click and another project's waiting chat (#954)", async () => {
    const server = await serve(join(root, "home-954"));
    const chrome = await launch();
    try {
      const page = await chrome.open("about:blank");
      await page.view({ width: 1440, height: 900 });
      await page.goto(server.url);
      await page.until(`document.documentElement.dataset.ready === "true"`);
      const project = async (name: string) => {
        await page.click("New project");
        await page.type('[role="dialog"] input', name);
        await page.click("Create", '[role="dialog"] button');
        await page.until(openIn(name));
        await page.until(LOADED);
      };
      await project("First film");

      // An example goes under what's typed, in the thread and in a side chat.
      const value = (box: string) => page.eval<string>(`document.querySelector("${box}").value`);
      await page.type("#message", "My brief");
      await page.click("Cut the pauses and add captions", "main button");
      // Clicked again, it isn't there twice.
      await page.click("Cut the pauses and add captions", "main button");
      expect(await value("#message")).toBe("My brief\nCut the pauses and add captions");

      // A double click's two clicks on New chat make one.
      await sideShows(page, "Side chat");
      await page.eval(
        `for (const detail of [1, 2]) document.querySelector("${NEW}").dispatchEvent(new MouseEvent("click", { bubbles: true, detail }))`,
      );
      const box = `#review-panel > [role='tabpanel']:not([hidden]) #side-message`;
      await page.until(`document.querySelector("${box}")`);
      const sides = () =>
        page.eval<number>(
          `(async () => (await (await fetch("/api/state")).json()).projects.flatMap((p) => p.threads).filter((t) => t.side).length)()`,
        );
      await Bun.sleep(500);
      expect(await sides()).toBe(1);
      await page.type(box, "Side brief");
      await page.click(
        "Suggest a title",
        "#review-panel > [role='tabpanel']:not([hidden]) section button",
      );
      expect(await value(box)).toBe("Side brief\nSuggest a title for this video");

      await chat(page, "Ask me");
      await page.until(`${PANEL}.innerText.includes("Go ahead with Ask me?")`);

      // The waiting chat's project is marked only while another project is open.
      const marked = `!!document.querySelector("#sidebar [data-side-chat]")?.innerText.includes("First film")`;
      expect(await page.eval<boolean>(marked)).toBe(false);
      // Settled from elsewhere, the open thread has no side panel, so its project is marked.
      await page.eval(`(async () => {
        const state = await (await fetch("/api/state")).json();
        const t = state.projects.flatMap((p) => p.threads).find((t) => !t.side);
        await fetch("/api/threads/" + t.id, { method: "POST",
          headers: { "content-type": "application/json" }, body: JSON.stringify({ archived: true }) });
      })()`);
      await page.until(marked);
      await project("Second film");
      await page.until(marked);
      await shot(page, "project-needs-you");
      // Every thread there is settled, so opening the chat starts one for it to be beside.
      await page.click("First film", "#sidebar [data-side-chat] button");
      await page.until(openIn("First film"));
      await page.until(
        `${CHAT} === "Ask me" && ${PANEL}.innerText.includes("Go ahead with Ask me?")`,
      );
      expect(await page.eval<string>("document.activeElement.id")).toBe("side-tab-chat");
      expect(await page.eval<boolean>(marked)).toBe(false);
      await page.click("Second film", "#sidebar li button");
      await page.until(openIn("Second film"));
      await page.until(marked);
      // Answered, the mark goes; asked again, stopped and deleted, it goes too.
      const api = (path: string, body: object) =>
        page.eval(`fetch("/api/threads/" + window.asked + "/${path}", { method: "POST",
          headers: { "content-type": "application/json" }, body: JSON.stringify(${JSON.stringify(body)}) })
          .then((r) => r.status)`);
      // A question's id is the thread's own, sent to whoever watches the chat.
      const question = await page.eval<string>(`new Promise(async (done) => {
        const state = await (await fetch("/api/state")).json();
        window.asked = state.projects.flatMap((p) => p.threads).find((t) => t.side && t.waiting).id;
        const ws = new WebSocket("ws://" + location.host + "/api/ws");
        ws.onopen = () => ws.send(JSON.stringify({ type: "watch", thread: window.asked, again: true }));
        ws.onmessage = (e) => {
          const m = JSON.parse(e.data);
          if (m.type === "thread") done(m.items.find((i) => i.kind === "question").id);
        };
      })`);
      await api("answer", { question, answer: { allow: true } });
      await page.until(`!${marked}`);
      await api("send", { text: "Ask me" });
      await page.until(marked);
      // A waiting chat is stopped before it can be deleted; neither leaves the mark behind.
      await api("stop", {});
      expect(await api("delete", {})).toBe(200);
      await page.until(`!${marked}`);
    } finally {
      await chrome.close();
      await server.stop();
    }
  }, 90_000);
});
