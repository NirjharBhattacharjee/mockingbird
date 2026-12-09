import { afterAll, expect, test } from "bun:test";
import { DOWN, EXPIRED, http, type Link } from "../src/lib/transport.ts";

/**
 * The page's link to mockingbird when mockingbird stops and starts again
 * (#414), against a real local server. The page's address and fetch are
 * stood in for, as a browser would give them.
 */

const realFetch = globalThis.fetch;
afterAll(() => {
  globalThis.fetch = realFetch;
  delete (globalThis as { location?: unknown }).location;
});

const until = async (check: () => boolean) => {
  for (const end = Date.now() + 10_000; !check(); await Bun.sleep(10)) {
    if (Date.now() > end) throw new Error("timed out");
  }
};

test("losing mockingbird says so, and a newer start's refusal stops the page asking", async () => {
  // The first start: the state, and the socket.
  const first = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req, srv) {
      const { pathname } = new URL(req.url);
      if (pathname === "/api/ws") return srv.upgrade(req) ? undefined : new Response(null);
      return Response.json({ projects: [], agents: [] });
    },
    websocket: { message() {} },
  });
  const port = first.port;
  const base = `http://127.0.0.1:${port}`;
  Object.assign(globalThis, { location: new URL(base) });
  globalThis.fetch = ((path: string, init?: RequestInit) =>
    realFetch(new URL(path, base), init)) as typeof fetch;

  const t = http();
  const seen: Link[] = [];
  t.link((l) => seen.push(l));
  await until(() => first.pendingWebSockets === 1);
  expect(await t.state()).toEqual({ projects: [], agents: [] });

  // Stopped: the page says so, and a change asked for says it in words, not the browser's.
  first.stop(true);
  await until(() => seen.includes("down"));
  await expect(t.state()).rejects.toThrow(new Error(DOWN));

  // Started again on the same port: its new token refuses this page, which stops asking.
  let asked = 0;
  const again = Bun.serve({
    port,
    hostname: "127.0.0.1",
    fetch(req) {
      if (new URL(req.url).pathname === "/api/ws") asked++;
      return new Response("Open the workspace from its link.", { status: 403 });
    },
  });
  try {
    await until(() => seen.includes("expired"));
    expect(seen).toEqual(["down", "expired"]);
    await expect(t.state()).rejects.toThrow(new Error(EXPIRED));
    const tries = asked;
    await Bun.sleep(1500);
    expect(asked).toBe(tries);
  } finally {
    again.stop(true);
  }
}, 30_000);
