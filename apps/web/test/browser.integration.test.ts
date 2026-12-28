import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPage, launch, removeDir } from "./browser.ts";

test.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "a page that can't load fails at once with the network error, not the token (#1068)",
  async () => {
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
    const { port } = server;
    await server.stop(true);
    const chrome = await launch();
    try {
      const error = await chrome.open(`http://127.0.0.1:${port}/?token=secret`).then(
        () => "it loaded",
        (e: Error) => e.message,
      );
      // Any code: a Windows runner out of sockets for a moment says ERR_NO_BUFFER_SPACE.
      expect(error).toStartWith(`http://127.0.0.1:${port}/ didn't load: net::ERR_`);
      expect(error).not.toContain("secret");
    } finally {
      await chrome.close();
    }
  },
);

const READY = `document.documentElement.dataset.ready === "true"`;

test.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "a request lost as the workspace opens doesn't keep it shut (#1276)",
  async () => {
    const home = mkdtempSync(join(tmpdir(), "web-lost-"));
    mkdirSync(join(home, "projects"));
    const { startServer } = await import("../../daemon/src/workspace/server.ts");
    const server = await startServer({ home, agents: [], page: buildPage() });
    const chrome = await launch();
    try {
      for (const part of [".js", "/api/state", "/api/prefs"]) {
        const page = await chrome.open("about:blank");
        await page.cut(part);
        await page.goto(server.url);
        await page.until(READY);
        expect(await page.eval("document.body.innerText")).not.toContain("isn't running");
        await page.close();
      }
      // A wait that times out names what was lost.
      const page = await chrome.open(server.url);
      await page.cut("/api/lost");
      await page.eval(`fetch("/api/lost").catch(() => {})`);
      await expect(page.until("false", 100)).rejects.toThrow(
        /requests failed: GET http:.*\/api\/lost: net::ERR_INTERNET_DISCONNECTED/,
      );
    } finally {
      await chrome.close();
      await server.stop();
      await removeDir(home);
    }
  },
  60_000,
);

test.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "a workspace whose state was lost opens once its socket brings it, with nothing left to say (#1276)",
  async () => {
    const dist = buildPage();
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req, srv) {
        const { pathname } = new URL(req.url);
        if (pathname === "/api/ws") {
          // Later than the page has said it can't reach mockingbird.
          await Bun.sleep(1000);
          return srv.upgrade(req) ? undefined : new Response(null, { status: 400 });
        }
        if (pathname.startsWith("/api/")) return Response.json({});
        return new Response(Bun.file(join(dist, pathname === "/" ? "index.html" : pathname)));
      },
      websocket: {
        open: (ws) =>
          void ws.send(JSON.stringify({ type: "state", state: { projects: [], agents: [] } })),
        message() {},
      },
    });
    const chrome = await launch();
    try {
      const page = await chrome.open("about:blank");
      await page.cut("/api/state");
      await page.goto(`http://127.0.0.1:${server.port}/`);
      await page.until(`document.body.innerText.includes("isn't running")`);
      await page.until(READY);
      await page.until(`!document.body.innerText.includes("isn't running")`, 1000);
    } finally {
      await chrome.close();
      await server.stop(true);
    }
  },
  60_000,
);

test.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "a wait on a page that crashed ends, and says it doesn't answer (#1276)",
  async () => {
    const chrome = await launch();
    try {
      const page = await chrome.open("about:blank");
      page.allowError(/the page crashed/); // not said on Windows
      await page.goto("chrome://crash").catch(() => {});
      await expect(page.until("true", 100)).rejects.toThrow("the page doesn't answer");
    } finally {
      await chrome.close();
    }
  },
  20_000,
);
