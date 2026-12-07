import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Script } from "../../../packages/agents/src/index.ts";
import { buildPage, GIT_WORDS, launch } from "./browser.ts";

/**
 * The built page against the real workspace server and the scripted agent:
 * make a project, talk in a thread, answer the agent's question, reload, and
 * find the conversation still there.
 */

const root = mkdtempSync(join(tmpdir(), "web-server-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** A turn like a real one: a tool, then what it did. "Add music" asks before it does it. */
const script: Script = function* (turn, _n, answers) {
  if (turn.text === "Add music") {
    yield {
      type: "question",
      id: "q1",
      title: "Add calm music under the talking?",
      tool: "music",
      input: { mood: "calm" },
    };
    yield { type: "text", id: "t1", delta: answers[0]?.allow ? "Music added." : "No music then." };
    return;
  }
  yield { type: "tool", id: "u1", name: "edit", state: "running", input: { ops: [] } };
  yield { type: "tool", id: "u1", name: "edit", state: "done", output: "1 clip, 4.0s" };
  yield { type: "text", id: "t1", delta: `Done: ${turn.text}` };
};

/** The real server, with the scripted agent, keeping everything it writes under `root`. */
async function startServer(page: string) {
  process.env.MOCKINGBIRD_PROJECTS = join(root, "projects");
  const { startServer: start } = await import("../../daemon/src/workspace/server.ts");
  const { scripted } = await import("../../../packages/agents/src/index.ts");
  return start({ home: join(root, "home"), agents: [scripted(script)], page });
}

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "the page on the real server (integration)",
  () => {
    test("a project, a thread, a reply, a question, and the same conversation after a reload", async () => {
      const server = await startServer(buildPage());
      try {
        const chrome = await launch();
        try {
          const page = await chrome.open(server.url);
          const log = () => page.eval<string>(`document.querySelector('[role="log"]').innerText`);
          await page.until(`document.documentElement.dataset.ready === "true"`);
          expect(await page.eval<string>("document.body.innerText")).toContain("Welcome");

          await page.click("New project");
          await page.type('[role="dialog"] input', "Holiday film");
          await page.click("Create", '[role="dialog"] button');
          // Making a project starts its first thread and opens it.
          await page.until(
            `document.body.innerText.includes("What should we do with your video?")`,
          );
          expect(await page.eval<string>(`document.querySelector("nav").textContent`)).toContain(
            "Holiday film",
          );

          await page.type("#message", "Trim the start");
          await page.click("Send");
          await page.until(`document.body.innerText.includes("Done: Trim the start")`);
          await page.until(`!document.body.innerText.includes("Stop")`);

          // The agent's question waits for the user, and the answer lets it carry on.
          await page.type("#message", "Add music");
          await page.click("Send");
          await page.until(`document.body.innerText.includes("Add calm music under the talking?")`);
          await page.until(`document.querySelector("nav").textContent.includes("Needs you")`);
          await page.click("Allow", 'section[aria-label="A question for you"] button');
          await page.until(`document.body.innerText.includes("Music added.")`);
          await page.until(`!document.body.innerText.includes("Stop")`);
          expect(
            await page.eval<string>(`document.querySelector("nav").textContent`),
          ).not.toContain("Needs you");

          // The video beside the thread: nothing rendered yet, or the versions the turn saved.
          await page.click("Video", "header button");
          const panel = `document.querySelector('section[aria-label="Video"]')?.innerText ?? ""`;
          await page.until(`/Render a preview|What changed/.test(${panel})`);
          expect(await page.eval<string>(panel)).not.toMatch(GIT_WORDS);
          await page.click("Chat", "header button");

          const before = await log();
          // The old page is marked, so the wait can't be answered by it before the reload starts.
          await page.eval("window.old = true; location.reload()");
          await page.until(
            `!window.old && document.querySelector('[role="log"]')?.innerText.includes("Music added.")`,
          );
          const after = await log();
          expect(after).toBe(before);
          for (const kept of ["Trim the start", "You answered", "Allowed"]) {
            expect(after).toContain(kept);
          }
          expect(await page.eval<string>("document.body.innerText")).not.toMatch(GIT_WORDS);

          // A file attached in a browser goes to the server as plain bytes and comes back as a path.
          await page.eval(`(() => {
            const files = new DataTransfer();
            files.items.add(new File(["a clip"], "clip.txt", { type: "text/plain" }));
            const input = document.querySelector('input[type="file"]');
            input.files = files.files;
            input.dispatchEvent(new Event("change", { bubbles: true }));
          })()`);
          await page.until(`document.body.innerText.includes("clip.txt")`);
          const saved = new Bun.Glob("*/clip.txt").scanSync(join(root, "home", "uploads"));
          expect([...saved]).toHaveLength(1);

          // A folder the server refuses leaves the dialog open, with what was typed still in it.
          await page.click("Open a folder");
          await page.type('[role="dialog"] input', join(root, "no such folder"));
          await page.click("Open", '[role="dialog"] button');
          await page.until(`document.body.innerText.includes("isn't a folder")`);
          expect(
            await page.eval<string>(`document.querySelector('[role="dialog"] input').value`),
          ).toBe(join(root, "no such folder"));
        } finally {
          await chrome.close();
        }
      } finally {
        await server.stop();
      }
    }, 60_000);
  },
);
