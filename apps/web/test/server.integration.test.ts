import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Agent, AgentEvent, Script } from "../../../packages/agents/src/index.ts";
import { buildPage, GIT_WORDS, launch, type Page, removeDir, versionsIn } from "./browser.ts";

/**
 * The built page against the real workspace server and the scripted agent:
 * make a project, talk in a thread, answer the agent's question, change the
 * timeline by hand, reload, and find the conversation still there.
 */

const root = mkdtempSync(join(tmpdir(), "web-server-"));
afterAll(() => removeDir(root));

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

/** Finishes the draft the server is making. */
let finishDraft = () => {};

/**
 * The real server, with the scripted agent, keeping everything it writes under `root`. A draft
 * is a stand-in that gets halfway and waits there for `finishDraft`, so no test waits on ffmpeg
 * or misses the progress.
 */
async function startServer(page: string, agents?: Agent[]) {
  process.env.MOCKINGBIRD_PROJECTS = join(root, "projects");
  const { startServer: start } = await import("../../daemon/src/workspace/server.ts");
  const { scripted } = await import("../../../packages/agents/src/index.ts");
  return start({
    home: join(root, agents ? "slow" : "home"),
    agents: agents ?? [scripted(script)],
    page,
    draft: ({ progress }) => ({
      done: new Promise<void>((done) => {
        progress(0.5);
        finishDraft = done;
      }),
      stop() {},
    }),
  });
}

/** Puts two clips on the timeline of the one thread there is, as an agent's edit would. */
async function addClips() {
  const { edit } = await import("../../../packages/timeline/src/index.ts");
  const footage = join(root, "projects", "Holiday film", "footage");
  mkdirSync(footage, { recursive: true });
  writeFileSync(join(footage, "a.mp4"), "not really a video");
  const threads = join(root, "home", "threads");
  const [file] = new Bun.Glob("**/videos/*/project.json").scanSync(threads);
  if (!file) throw new Error("the thread has no project file");
  const clip = { op: "add", type: "clip", path: "../../footage/a.mp4" };
  edit(join(threads, file), [
    { ...clip, from: 0, to: 4 },
    { ...clip, from: 5, to: 8 },
    { op: "add", type: "text", text: "Hello", from: 0, to: 2 },
  ]);
}

/**
 * A change by hand (#384): the first clip, 4 s long, ends a second sooner. The server saves a
 * version and makes a draft, whose progress the page shows.
 */
async function byHand(page: Page) {
  const q = (selector: string) => `document.querySelector('#review-panel ${selector}')`;
  const saved = `${versionsIn("document.querySelector('#review-panel')")}`;
  const clip = q('[data-row="Clips"] button');
  await page.until(clip);
  expect(await page.eval<string>(`${clip}.getAttribute("aria-label")`)).toEndWith("0:00 to 0:04");
  const before = await page.eval<number>(saved);
  await page.click("All rows", "#review-panel button");
  await page.eval(`${clip}.click()`);
  await page.until(q('[data-hand="Ends at"]'));
  await page.eval(`${q('[data-hand="Ends at"]')}.select()`);
  await page.type('#review-panel [data-hand="Ends at"]', "3");
  await page.eval(
    `${q('[data-hand="Ends at"]')}.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))`,
  );
  await page.until(`${clip}.getAttribute("aria-label").endsWith("0:00 to 0:03")`);
  await page.until(`${saved} === ${before + 1}`).catch(async (error) => {
    // What the server says next to what the page shows, for a failure nobody can see happen.
    const said = await page.eval<string>(`(async () => {
      const s = await (await fetch("/api/state")).json();
      const v = await (await fetch("/api/threads/" + s.projects[0].threads[0].id + "/video")).json();
      return v.versions.length + " versions from the server, " + ${saved} + " on the page";
    })()`);
    throw new Error(`${(error as Error).message}: ${before} before the change, ${said}`);
  });
  const bar = q('[role="progressbar"]');
  await page.until(`${bar}?.getAttribute("aria-valuenow") === "50"`);
  finishDraft();
  await page.until(`!${bar}`);
  // Asking for a preview by hand goes the same way.
  await page.click("Render a preview", "#review-panel button");
  await page.until(`${bar}?.getAttribute("aria-valuenow") === "50"`);
  finishDraft();
  await page.until(`!${bar}`);
  expect(await page.eval<string>(`${q('[role="alert"]')}?.innerText ?? ""`)).toBe("");

  // The other changes, each one a version and a draft on the real server.
  const clips = `[...document.querySelectorAll('#review-panel [data-row="Clips"] button')]`;
  const labels = () => page.eval<string[]>(`${clips}.map((b) => b.getAttribute("aria-label"))`);
  let versions = before + 1;
  const made = async () => {
    versions++;
    await page.until(`${saved} === ${versions}`);
    await page.until(`${bar}?.getAttribute("aria-valuenow") === "50"`);
    finishDraft();
    await page.until(`!${bar}`);
  };
  // Split: a click a second into the first clip selects it and puts the playhead there.
  const row = await page.eval<{ x: number; y: number; w: number; h: number }>(
    `(() => { const r = ${q('[data-row="Clips"]')}.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`,
  );
  const at = { x: row.x + row.w / 6, y: row.y + row.h / 2 };
  await page.mouse("down", at.x, at.y);
  await page.mouse("up", at.x, at.y);
  await page.click("Split here", '[aria-label="Video"] button:not(:disabled)');
  await made();
  expect((await labels()).map((l) => l.split(", ")[1])).toEqual([
    "0:00 to 0:01",
    "0:01 to 0:03",
    "0:03 to 0:06",
  ]);
  // Moved later, the first clip is the second.
  await page.eval(`${clip}.click()`);
  await page.click("Move later", '[aria-label="Video"] button:not(:disabled)');
  await made();
  expect((await labels())[0]).toEndWith("0:00 to 0:02");
  // Deleted, two are left.
  await page.eval(`${clip}.click()`);
  await page.click("Delete", '[aria-label="Video"] button:not(:disabled)');
  await made();
  expect((await labels()).length).toBe(2);
  // A text's words.
  const text = q('[data-row="Text"] button');
  await page.eval(`${text}.click()`);
  await page.until(q('[data-hand="Words"]'));
  await page.eval(`${q('[data-hand="Words"]')}.select()`);
  await page.type('#review-panel [data-hand="Words"]', "Hello there");
  await page.eval(
    `${q('[data-hand="Words"]')}.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))`,
  );
  await made();
  expect(await page.eval<string>(`${text}.getAttribute("aria-label")`)).toStartWith("Hello there");
  expect(await page.eval<string>(`${q('[role="alert"]')}?.innerText ?? ""`)).toBe("");
}

/**
 * A long turn (#398): quiet while it thinks, then a render, each step held until the test
 * lets it go with `next`, then the reply.
 */
let held = Promise.withResolvers<() => void>();
/** Lets the agent go on, once it has stopped at its step. */
const next = async () => {
  const go = await held.promise;
  held = Promise.withResolvers();
  go();
};
const slow: Agent = {
  id: "slow",
  name: "Slow agent",
  start: () => ({
    async *send(): AsyncIterable<AgentEvent> {
      const step = () => new Promise<void>((go) => held.resolve(go));
      yield { type: "session", id: "slow-1" };
      await step();
      const render = { type: "tool", id: "r1", name: "mcp__mockingbird__render" } as const;
      yield { ...render, state: "running", input: { project: "project.json" } };
      await step();
      yield { ...render, state: "done", output: "Rendered 0:04." };
      yield { type: "text", id: "t1", delta: "Your video is rendered." };
      yield { type: "done", reason: "finished" };
    },
    answer() {},
    stop() {},
  }),
};

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "the page on the real server (integration)",
  () => {
    test("a long turn shows what the agent is doing, and its reply after the page reconnects", async () => {
      const server = await startServer(buildPage(), [slow]);
      try {
        const chrome = await launch();
        try {
          const page = await chrome.open(server.url);
          // The line without the time it counts.
          const status = `(document.querySelector('[role="log"] [data-progress]')?.innerText ?? "").replace(/ [\\d a-z]+ s$/, "")`;
          await page.until(`document.documentElement.dataset.ready === "true"`);
          await page.click("New project");
          await page.type('[role="dialog"] input', "Long turn");
          await page.click("Create", '[role="dialog"] button');
          await page.until(
            `document.body.innerText.includes("What should we do with your video?")`,
          );
          await page.type("#message", "Render it");
          await page.click("Send");
          // Thinking: nothing has come back yet, and the page still says it's working.
          await page.until(`${status} === "Working…"`);
          await next();
          await page.until(`${status} === "Rendering the video…"`);
          // The page goes away and comes back while the render runs.
          await page.eval("window.old = true; location.reload()");
          await page.until(`!window.old && ${status} === "Rendering the video…"`);
          await next();
          await page.until(`document.body.innerText.includes("Your video is rendered.")`);
          await page.until(`${status} === ""`);
          expect(await page.eval<string>("document.body.innerText")).not.toMatch(GIT_WORDS);
        } finally {
          await chrome.close();
        }
      } finally {
        await server.stop();
      }
    }, 60_000);

    test("a project, a thread, a reply, a question, and the same conversation after a reload", async () => {
      const server = await startServer(buildPage());
      try {
        const chrome = await launch();
        try {
          const page = await chrome.open(server.url);
          page.allowError(/^404 from .*\/still\?/); // the footage isn't really a video
          page.expectError(/^400 from .*\/api\/projects$/); // the folder that isn't there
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

          await addClips();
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
          await page.click("Tabs", "header button");
          const panel = `document.querySelector('#review-panel')?.innerText ?? ""`;
          await page.until(`/Render a preview|What changed/.test(${panel})`);
          expect(await page.eval<string>(panel)).not.toMatch(GIT_WORDS);

          await byHand(page);
          expect(await page.eval<string>(panel)).not.toMatch(GIT_WORDS);
          await page.click("Conversation", "header button");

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

    test("a project's name that can't be used says why under the field, in words (#412)", async () => {
      const server = await startServer(buildPage());
      try {
        const chrome = await launch();
        try {
          const page = await chrome.open(server.url);
          page.expectError(/^400 from .*\/api\/projects$/);
          const dialog = `document.querySelector('[role="dialog"]')`;
          const under = `(${dialog}?.querySelector('[role="alert"]')?.innerText ?? "")`;
          const banner = `document.querySelector('main > [role="alert"]')`;
          await page.until(`document.documentElement.dataset.ready === "true"`);
          const create = async (name: string) => {
            await page.click("New project");
            await page.type('[role="dialog"] input', name);
            await page.click("Create", '[role="dialog"] button');
          };
          await create("Summer trip");
          await page.until(`!${dialog} && document.querySelector('[role="log"]')`);

          // Taken: said under the field, without the folder's path, and gone once the name changes.
          await create("Summer trip");
          await page.until(`${under}`);
          expect(await page.eval<string>(under)).toBe(
            "There's already a folder called Summer trip. Pick another name, or open that folder.",
          );
          expect(await page.eval(`!!${banner}`)).toBe(false);
          await page.text(" 2");
          await page.until(`!${under}`);

          // Too long: a sentence, not the system's message with the path in it.
          await page.eval(`${dialog}.querySelector("input").select()`);
          await page.text("Very long name ".repeat(20));
          await page.click("Create", '[role="dialog"] button');
          await page.until(`${under}`);
          expect(await page.eval<string>(under)).toBe("That name is too long. Use a shorter one.");

          // What a folder's name can't have is said before the project is made.
          await page.eval(`${dialog}.querySelector("input").select()`);
          await page.text("a/b\\c:d*e?f Trip");
          await page.until(`${dialog}.innerText.includes("It will be called a b c d e f Trip.")`);
          await page.click("Create", '[role="dialog"] button');
          await page.until(`!${dialog}`);
          expect(await page.eval<string>(`document.querySelector("nav").innerText`)).toContain(
            "a b c d e f Trip",
          );
          expect(await page.eval<string>("document.body.innerText")).not.toContain(root);
        } finally {
          await chrome.close();
        }
      } finally {
        await server.stop();
      }
    }, 60_000);

    test("losing mockingbird says so and holds the controls, and a new start says how to open it (#414)", async () => {
      const dist = buildPage();
      const first = await startServer(dist);
      const { port } = first;
      let again: Awaited<ReturnType<typeof startServer>> | undefined;
      try {
        const chrome = await launch();
        try {
          const page = await chrome.open(first.url);
          page.expectError(/^403 from http:\/\/[^/]+\/(api\/state)?$/); // the old link, once it has started again
          const status = `(document.querySelector('main > [role="status"]')?.innerText ?? "")`;
          const off = (label: string) =>
            page.eval<boolean>(
              `[...document.querySelectorAll("button")].find((b) => b.innerText.trim() === ${JSON.stringify(label)} || b.getAttribute("aria-label")?.startsWith(${JSON.stringify(label)})).disabled`,
            );
          await page.until(`document.documentElement.dataset.ready === "true"`);
          await page.click("New project");
          await page.type('[role="dialog"] input', "Engine stops");
          await page.click("Create", '[role="dialog"] button');
          // The conversation used last opens first, so wait for the new project's own (#410).
          await page.until(
            `document.querySelector('section[aria-label="Engine stops"] [aria-current="page"]') && document.querySelector("#message")`,
          );
          await page.type("#message", "Trim the start");
          expect(await page.eval(status)).toBe("");

          await first.stop();
          await page.until(`${status}.startsWith("mockingbird isn't running.")`);
          for (const label of ["Send", "New project", "New thread in"]) {
            expect({ label, off: await off(label) }).toEqual({ label, off: true });
          }
          // What was typed stays, and Enter doesn't try to send it.
          await page.key("Enter");
          expect(await page.eval<string>(`document.querySelector("#message").value`)).toBe(
            "Trim the start",
          );
          expect(await page.eval<string>("document.body.innerText")).not.toContain(
            "Failed to fetch",
          );

          // Started again on the same port, with a new token: the page can't get in by itself.
          const { startServer: start } = await import("../../daemon/src/workspace/server.ts");
          const { scripted } = await import("../../../packages/agents/src/index.ts");
          again = await start({
            home: join(root, "home"),
            agents: [scripted(script)],
            page: dist,
            port,
          });
          await page.until(
            `${status}.startsWith("mockingbird has started again, with a new link.")`,
          );
          expect(await off("Send")).toBe(true);
          await page.eval("window.old = true; location.reload()");
          await page.until(
            `!window.old && document.body?.innerText.includes("mockingbird workspace")`,
          );
          expect(await page.eval<string>("document.body.innerText")).toContain(
            "run mockingbird workspace again.",
          );
          // The link this start printed opens it, with the thread still there.
          await page.goto(again.url);
          await page.until(`document.querySelector("nav")?.innerText.includes("Engine stops")`);
        } finally {
          await chrome.close();
        }
      } finally {
        await first.stop().catch(() => {});
        await again?.stop();
      }
    }, 60_000);

    test("a thread opened while the connection is down is what a new window opens (#443)", async () => {
      const server = await startServer(buildPage());
      try {
        const chrome = await launch();
        try {
          const page = await chrome.open(server.url);
          const title = `document.querySelector("h1")?.innerText`;
          await page.until(`document.documentElement.dataset.ready === "true"`);
          // The page's socket, kept the next time the page says something on it.
          await page.eval(`(() => {
            const send = WebSocket.prototype.send;
            WebSocket.prototype.send = function (data) {
              window.socket = this;
              return send.call(this, data);
            };
          })()`);
          await page.click("New project");
          await page.type('[role="dialog"] input', "Dropped");
          await page.click("Create", '[role="dialog"] button');
          // The thread used last opens first, so wait for the new project's own.
          await page.until(
            `document.querySelector('section[aria-label="Dropped"] [aria-current="page"]') && ${title} === "New thread 1"`,
          );
          const one = await page.eval<string>("location.hash");
          await page.eval(
            `document.querySelector('button[aria-label="New thread in Dropped"]').click()`,
          );
          await page.until(`${title} === "New thread 2"`);

          // The connection drops, and the first thread is opened before it's back.
          await page.eval(
            `window.socket.close(); window.was = window.socket; location.hash = ${JSON.stringify(one)}`,
          );
          await page.until(`${title} === "New thread 1"`);
          // Back, and the page has said what it watches again.
          await page.until("window.socket !== window.was");

          const fresh = await chrome.open(server.url);
          await fresh.until(`document.documentElement.dataset.ready === "true"`);
          await fresh.until(title);
          expect(await fresh.eval<string>(title)).toBe("New thread 1");
        } finally {
          await chrome.close();
        }
      } finally {
        await server.stop();
      }
    }, 60_000);
  },
);
