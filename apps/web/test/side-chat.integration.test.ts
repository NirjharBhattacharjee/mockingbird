import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Script } from "../../../packages/agents/src/index.ts";
import { buildPage, GIT_WORDS, launch } from "./browser.ts";

/**
 * The sidebar's side chat (#540) against the real workspace server and the
 * scripted agent: it answers while the open thread's agent is still at work,
 * its question shows in it, and it never shows in the thread list or Settled.
 */

const root = mkdtempSync(join(tmpdir(), "web-side-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** "Render it" waits on the user, so the open thread stays busy; "Ask me" asks in the side chat. */
const script: Script = function* (turn, _n, answers) {
  if (turn.text === "Render it" || turn.text === "Ask me") {
    yield { type: "question", id: "q1", title: `Go ahead with ${turn.text}?`, tool: "render" };
    yield { type: "text", id: "t1", delta: answers[0]?.allow ? "Went ahead." : "Left it." };
    return;
  }
  yield { type: "text", id: "t1", delta: `Side answer: ${turn.text}` };
};

const SIDE = `document.querySelector('section[aria-label^="Side chat"]')`;
const MAIN = `document.querySelector('main [role="log"]')`;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the side chat (integration)", () => {
  test("answers while the open thread's agent works, and stays out of the list", async () => {
    process.env.MOCKINGBIRD_PROJECTS = join(root, "projects");
    const { startServer } = await import("../../daemon/src/workspace/server.ts");
    const { scripted } = await import("../../../packages/agents/src/index.ts");
    const server = await startServer({
      home: join(root, "home"),
      agents: [scripted(script)],
      page: buildPage(),
    });
    try {
      const chrome = await launch();
      try {
        const page = await chrome.open(server.url);
        await page.view({ width: 1280, height: 800 });
        await page.until(`document.documentElement.dataset.ready === "true"`);
        await page.click("New project");
        await page.type('[role="dialog"] input', "Side film");
        await page.click("Create", '[role="dialog"] button');
        await page.until(`document.body.innerText.includes("What should we do with your video?")`);

        // The open thread's agent is busy, waiting on its question.
        await page.type("#message", "Render it");
        await page.click("Send");
        await page.until(`${MAIN}?.innerText.includes("Go ahead with Render it?")`);

        await page.click("Chat", '[role="tab"]');
        await page.until(`${SIDE}?.innerText.includes("Ask anything while the agent works")`);
        await page.type("#side-message", "What next?");
        await page.click("Send", 'section[aria-label^="Side chat"] button');
        await page.until(`${SIDE}.innerText.includes("Side answer: What next?")`);
        // The open thread is still waiting: its question is unanswered, its agent unstopped.
        expect(await page.eval<string>(`${MAIN}.innerText`)).not.toContain("Side answer");
        expect(
          await page.eval<boolean>(
            `!!document.querySelector('main [aria-label="A question for you"]')`,
          ),
        ).toBe(true);

        // A question the side agent raises is answered in the side chat, not the open thread.
        await page.until(`!${SIDE}.innerText.includes("Stop")`);
        await page.type("#side-message", "Ask me");
        await page.click("Send", 'section[aria-label^="Side chat"] button');
        await page.until(`${SIDE}.innerText.includes("Go ahead with Ask me?")`);
        expect(await page.eval<string>(`${MAIN}.innerText`)).not.toContain("Ask me");
        // The page's title says it needs you, so the Chat tab says where, from the other tab too.
        const chatTab = `document.querySelector('#sidebar [data-tab="chat"]').textContent`;
        expect(await page.eval<string>("document.title")).toContain("Needs you");
        await page.click("Projects", '[role="tab"]');
        expect(await page.eval<string>(chatTab)).toContain("needs you");
        await page.click("Chat", '[role="tab"]');
        await page.click(
          "Allow",
          'section[aria-label^="Side chat"] section[aria-label="A question for you"] button',
        );
        await page.until(`${SIDE}.innerText.includes("Went ahead.")`);
        expect(await page.eval<string>(chatTab)).not.toContain("needs you");
        expect(await page.eval<string>("document.body.innerText")).not.toMatch(GIT_WORDS);

        // Settled, the side chat is still in neither the thread list nor Settled.
        await page.eval(`(async () => {
          const s = await (await fetch("/api/state")).json();
          const side = s.projects[0].threads.find((t) => t.side);
          await fetch("/api/threads/" + side.id, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ archived: true }),
          });
        })()`);
        await page.click("Projects", '[role="tab"]');
        await page.until(`document.querySelector('nav[aria-label="Projects"]')`);
        const list = await page.eval<string>(`document.querySelector("#sidebar").innerText`);
        expect(list).not.toContain("What next?");
        // The state says it's settled; Settled still counts none.
        await page.until(
          `(async () => (await (await fetch("/api/state")).json()).projects[0].threads.some((t) => t.side && t.archived))()`,
        );
        expect(
          await page.eval<string>(
            `document.querySelector('[aria-label^="Settled threads"]').getAttribute("aria-label")`,
          ),
        ).toBe("Settled threads (0)");
      } finally {
        await chrome.close();
      }
    } finally {
      await server.stop();
    }
  }, 60_000);

  test("a side chat that couldn't be opened can be tried again from the tab (#554)", async () => {
    process.env.MOCKINGBIRD_PROJECTS = join(root, "projects-retry");
    const { startServer } = await import("../../daemon/src/workspace/server.ts");
    const { scripted } = await import("../../../packages/agents/src/index.ts");
    const server = await startServer({
      home: join(root, "home-retry"),
      agents: [scripted(script)],
      page: buildPage(),
    });
    try {
      const chrome = await launch();
      try {
        const page = await chrome.open(server.url);
        await page.view({ width: 1280, height: 800 });
        await page.until(`document.documentElement.dataset.ready === "true"`);
        await page.click("New project");
        await page.type('[role="dialog"] input', "Retry film");
        await page.click("Create", '[role="dialog"] button');
        await page.until(`document.body.innerText.includes("What should we do with your video?")`);
        // The first ask to make the side chat fails, as a server that's away would.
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
        await page.click("Chat", '[role="tab"]');
        await page.until(
          `document.querySelector('#sidebar [role="alert"]')?.innerText.includes("couldn't be opened")`,
        );
        await page.click("Try again", "#sidebar button");
        await page.until(`document.querySelector("#side-message")`);
        expect(await page.eval<boolean>("window.failedOnce")).toBe(true);
        // The failure was the tab's own: once it works, no error banner is left.
        expect(await page.eval<boolean>(`!document.querySelector('[role="alert"]')`)).toBe(true);
      } finally {
        await chrome.close();
      }
    } finally {
      await server.stop();
    }
  }, 60_000);
});
