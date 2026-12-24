import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Script } from "../../../packages/agents/src/index.ts";
import { buildPage, launch, type Page, removeDir } from "./browser.ts";

/**
 * The conversation against the real workspace server and the scripted agent
 * (#559): a wide code line and a long file name, links that go nowhere, and
 * a message sent from another window.
 */

const root = mkdtempSync(join(tmpdir(), "web-wide-"));
afterAll(() => removeDir(root));

const script: Script = function* (turn) {
  const reply =
    turn.text === "wide"
      ? `Run:\n\n\`\`\`\n${"x".repeat(300)}\n\`\`\`\n`
      : turn.text === "links"
        ? "[rel](../../footage/a.mp4) [js](javascript:alert(1)) [web](https://example.com/x) [mail](mailto:a@b.co)"
        : `Done: ${turn.text}`;
  yield { type: "text", id: "t1", delta: reply };
};

const scroller = `document.querySelector('[role="log"]').parentElement`;

/** Runs `body` on a page open on a new project's thread, at `size`, against its own server. */
async function session(
  name: string,
  size: { width: number; height: number },
  body: (page: Page) => Promise<void>,
) {
  process.env.MOCKINGBIRD_PROJECTS = join(root, `projects-${name}`);
  const { startServer } = await import("../../daemon/src/workspace/server.ts");
  const { scripted } = await import("../../../packages/agents/src/index.ts");
  const server = await startServer({
    home: join(root, `home-${name}`),
    agents: [scripted(script)],
    page: buildPage(),
  });
  try {
    const chrome = await launch();
    try {
      const page = await chrome.open(server.url);
      await page.view(size);
      await page.until(`document.documentElement.dataset.ready === "true"`);
      await page.click("New project");
      await page.type('[role="dialog"] input', "Wide film");
      await page.click("Create", '[role="dialog"] button');
      await page.until(`document.querySelector("#message")`);
      await body(page);
    } finally {
      await chrome.close();
    }
  } finally {
    await server.stop();
  }
}

/** Sends `text` and waits for the agent's last word. */
async function say(page: Page, text: string, reply: string) {
  await page.type("#message", text);
  await page.click("Send", 'button[type="submit"]');
  await page.until(`document.body.innerText.includes(${JSON.stringify(reply)})`);
  await page.until(`!document.querySelector("[data-progress]")`);
}

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the conversation (#559)", () => {
  for (const width of [1440, 390]) {
    test(`a long code line scrolls inside its box and a long file name is cut, at ${width} px`, async () => {
      await session(`wide${width}`, { width, height: 800 }, async (page) => {
        await say(page, "wide", "xxxxxxxxxx");
        await page.eval(`(() => {
          const input = document.querySelector('form input[type="file"]');
          const data = new DataTransfer();
          data.items.add(new File(["x"], "IMG_20241214_093045_holiday_in_the_mountains_final_cut_v3.mp4"));
          input.files = data.files;
          input.dispatchEvent(new Event("change", { bubbles: true }));
        })()`);
        await page.until(
          // The spinner is an item too: the file is up once it can be removed.
          `document.querySelector('ul[aria-label="Attached files"] [aria-label^="Remove "]')`,
        );
        await say(page, "second", "Done: second");
        const m = await page.eval<{
          scroll: number;
          client: number;
          pre: boolean;
          right: number;
          chip: number;
        }>(`(() => {
          const sc = ${scroller};
          const pre = document.querySelector(".md pre");
          const mine = [...document.querySelectorAll('[role="log"] .bg-primary')].pop();
          return {
            scroll: sc.scrollWidth,
            client: sc.clientWidth,
            pre: pre.scrollWidth > pre.clientWidth,
            right: mine.getBoundingClientRect().right,
            chip: [...document.querySelectorAll('[role="log"] ul li')].pop().getBoundingClientRect().right,
          };
        })()`);
        expect(m.scroll).toBeLessThanOrEqual(m.client);
        expect(m.pre).toBe(true);
        expect(m.right).toBeLessThanOrEqual(width);
        expect(m.chip).toBeLessThanOrEqual(width);
      });
    }, 60_000);
  }

  test("a link that isn't a web or mail address goes nowhere", async () => {
    await session("links", { width: 1280, height: 800 }, async (page) => {
      await say(page, "links", "rel js");
      const links = await page.eval<string[]>(
        `[...document.querySelectorAll('.md a')].map((a) => a.textContent)`,
      );
      expect(links).toEqual(["web", "mail"]);
    });
  }, 60_000);

  test("a message sent from another window leaves this one where it is, one sent here comes into view", async () => {
    await session("scroll", { width: 1280, height: 500 }, async (page) => {
      for (let i = 0; i < 7; i++) await say(page, `filler ${i}`, `Done: filler ${i}`);
      const bottom = `${scroller}.scrollHeight - ${scroller}.scrollTop - ${scroller}.clientHeight < 48`;
      expect(
        await page.eval<boolean>(`${scroller}.scrollHeight > ${scroller}.clientHeight + 200`),
      ).toBe(true);
      // Told of the scroll at once, as a wheel tells it: a reply still being drawn would
      // otherwise put the reader back at the bottom before the browser said they'd moved.
      await page.eval(`${scroller}.scrollTop = 0; ${scroller}.dispatchEvent(new Event("scroll"))`);
      // Another window: a send to the same thread that doesn't go through this page's box.
      await page.eval(`(async () => {
        const s = await (await fetch("/api/state")).json();
        const id = s.projects[0].threads[0].id;
        await fetch("/api/threads/" + id + "/send", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text: "from elsewhere" }),
        });
      })()`);
      await page.until(`document.body.innerText.includes("Done: from elsewhere")`);
      await Bun.sleep(200);
      expect(await page.eval<number>(`${scroller}.scrollTop`)).toBe(0);
      // What this window sends comes into view whatever was being read (#416).
      await page.type("#message", "mine");
      await page.click("Send", 'button[type="submit"]');
      await page.until(`document.body.innerText.includes("Done: mine")`);
      expect(await page.eval<boolean>(bottom)).toBe(true);
    });
  }, 90_000);
});
