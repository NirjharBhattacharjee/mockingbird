import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPage, GIT_WORDS, launch } from "./browser.ts";

/**
 * The built page against the real workspace server and the scripted agent:
 * make a project, talk in a thread, reload, and find the conversation still there.
 */

const root = mkdtempSync(join(tmpdir(), "web-server-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** The real server, with the scripted agent, keeping everything it writes under `root`. */
async function startServer(page: string) {
  process.env.MOCKINGBIRD_PROJECTS = join(root, "projects");
  const { startServer: start } = await import("../../daemon/src/workspace/server.ts");
  const { scripted } = await import("../../../packages/agents/src/index.ts");
  return start({ home: join(root, "home"), agents: [scripted()], page });
}

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "the page on the real server (integration)",
  () => {
    test("a project, a thread, a reply, and the same conversation after a reload", async () => {
      const server = await startServer(buildPage());
      const chrome = await launch();
      try {
        const page = await chrome.open(server.url);
        await page.until(`document.documentElement.dataset.ready === "true"`);
        expect(await page.eval<string>("document.body.innerText")).toContain("Welcome");

        await page.click("New project");
        await page.type('[role="dialog"] input', "Holiday film");
        await page.click("Create", '[role="dialog"] button');
        // Making a project starts its first thread and opens it.
        await page.until(`document.body.innerText.includes("What should we do with your video?")`);
        expect(await page.eval<string>(`document.querySelector("nav").textContent`)).toContain(
          "Holiday film",
        );

        await page.type("#message", "Trim the start");
        await page.click("Send");
        await page.until(`document.body.innerText.includes("Done: Trim the start")`);
        await page.until(`!document.body.innerText.includes("Stop")`);

        const before = await page.eval<string>(`document.querySelector('[role="log"]').innerText`);
        await page.eval("location.reload()");
        await page.until(`document.querySelector('[role="log"]')?.innerText.includes("Done:")`);
        const after = await page.eval<string>(`document.querySelector('[role="log"]').innerText`);
        expect(after).toBe(before);
        expect(after).toContain("Trim the start");
        expect(await page.eval<string>("document.body.innerText")).not.toMatch(GIT_WORDS);
      } finally {
        await chrome.close();
        await server.stop();
      }
    }, 60_000);
  },
);
