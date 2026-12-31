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

test("a thread opened while the socket is down counts as opened once it's up (#443)", async () => {
  const got: unknown[] = [];
  const sockets: { close(): void }[] = [];
  let refusing = false;
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req, srv) {
      if (new URL(req.url).pathname === "/api/ws") {
        return srv.upgrade(req) ? undefined : new Response(null);
      }
      return refusing
        ? new Response("no", { status: 403 })
        : Response.json({ projects: [], agents: [] });
    },
    websocket: {
      open(ws) {
        sockets.push(ws);
      },
      message(_, raw) {
        got.push(JSON.parse(String(raw)));
      },
    },
  });
  const base = `http://127.0.0.1:${server.port}`;
  Object.assign(globalThis, { location: new URL(base) });
  globalThis.fetch = ((path: string, init?: RequestInit) =>
    realFetch(new URL(path, base), init)) as typeof fetch;
  try {
    const t = http();
    // Not connected yet: the open waits, and is still an opening.
    t.watch("a");
    await until(() => got.length === 1);
    expect(got).toEqual([{ type: "watch", thread: "a" }]);

    // Dropped, and B opened before the page is back: only A's watch is a reconnect.
    got.length = 0;
    sockets[0]?.close();
    await Bun.sleep(100);
    t.watch("b");
    await until(() => got.length === 2);
    expect(got).toEqual([
      { type: "watch", thread: "a", again: true },
      { type: "watch", thread: "b" },
    ]);

    // From then on B is watched again like any other.
    got.length = 0;
    sockets[1]?.close();
    await until(() => got.length === 2);
    expect(got).toContainEqual({ type: "watch", thread: "b", again: true });

    // Refused, as by a newer start, the page stops trying, so nothing retries after the test.
    const seen: Link[] = [];
    t.link((l) => seen.push(l));
    refusing = true;
    sockets[2]?.close();
    await until(() => seen.includes("expired"));
  } finally {
    server.stop(true);
  }
}, 30_000);

test("a thread two views watch stays watched until both let go (#558)", async () => {
  const said: string[] = [];
  const sockets: { close(): void }[] = [];
  let refusing = false;
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req, srv) {
      if (new URL(req.url).pathname === "/api/ws") {
        return srv.upgrade(req) ? undefined : new Response(null);
      }
      return refusing
        ? new Response("no", { status: 403 })
        : Response.json({ projects: [], agents: [] });
    },
    websocket: {
      open(ws) {
        sockets.push(ws);
      },
      message(_, raw) {
        const m = JSON.parse(String(raw));
        said.push(`${m.type} ${m.thread}`);
      },
    },
  });
  try {
    const base = `http://127.0.0.1:${server.port}`;
    Object.assign(globalThis, { location: new URL(base) });
    globalThis.fetch = ((path: string, init?: RequestInit) =>
      realFetch(new URL(path, base), init)) as typeof fetch;
    const t = http();
    t.watch("t1");
    t.watch("t1");
    await until(() => said.includes("watch t1"));
    t.unwatch("t1");
    t.watch("t2");
    await until(() => said.includes("watch t2"));
    expect(said).not.toContain("unwatch t1");
    t.unwatch("t1");
    await until(() => said.includes("unwatch t1"));

    // Refused, as by a newer start, the page stops trying, so nothing retries after the test.
    const seen: Link[] = [];
    t.link((l) => seen.push(l));
    refusing = true;
    sockets[0]?.close();
    await until(() => seen.includes("expired"));
  } finally {
    server.stop(true);
  }
}, 30_000);

test("nothing is asked about a thread this page is deleting until that's answered (#1417)", async () => {
  const asked: string[] = [];
  const sockets: { close(): void }[] = [];
  let answer = (_: Response) => {};
  let refusing = false;
  const threads = [{ id: "a" }, { id: "b" }];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req, srv) {
      const { pathname } = new URL(req.url);
      if (pathname === "/api/ws") return srv.upgrade(req) ? undefined : new Response(null);
      if (refusing) return new Response("no", { status: 403 });
      asked.push(pathname);
      if (req.method === "GET") return Response.json({});
      return new Promise<Response>((r) => {
        answer = r;
      });
    },
    websocket: {
      open(ws) {
        sockets.push(ws);
        const state = { projects: [{ id: "p", threads }], agents: [] };
        ws.send(JSON.stringify({ type: "state", state }));
      },
      message() {},
    },
  });
  try {
    const base = `http://127.0.0.1:${server.port}`;
    Object.assign(globalThis, { location: new URL(base) });
    globalThis.fetch = ((path: string, init?: RequestInit) =>
      realFetch(new URL(path, base), init)) as typeof fetch;
    const t = http();
    await new Promise<void>((heard) => t.subscribe(() => heard()));

    const end = (p: Promise<unknown>) =>
      p.then(
        () => "done",
        (e: Error & { status: number }) => `${e.status}: ${e.message}`,
      );
    /** How a delete ends that's answered with `said`, how all that's asked of `x` meanwhile does, and how many asks went out. */
    const meanwhile = async (deleting: Promise<void>, x: string, said: Response) => {
      const done = end(deleting);
      const asks = [t.video(x), t.captions(x, "v"), t.stays(x, "delete"), t.size(x)].map(end);
      await t.video("c"); // asked after them, and answered
      await until(() => asked.length >= 2);
      expect(asked.filter((p) => p.includes(`/${x}/`) && !p.endsWith("/delete"))).toEqual([]);
      answer(said);
      return [await done, new Set(await Promise.all(asks)), asked.splice(0).length];
    };

    // Refused, what was asked meanwhile goes out after all.
    const no = Response.json({ error: "Stop the agent first." }, { status: 409 });
    expect(await meanwhile(t.deleteThread("a"), "a", no)).toEqual([
      "409: Stop the agent first.",
      new Set(["done"]),
      6,
    ]);
    // Gone, it never does. A project's threads go with it.
    const gone = ["done", new Set(["404: That thread isn't there any more."]), 2];
    expect(await meanwhile(t.deleteThread("a"), "a", Response.json({}))).toEqual(gone);
    expect(await meanwhile(t.removeProject("p"), "b", Response.json({}))).toEqual(gone);

    // Refused, as by a newer start, the page stops trying, so nothing retries after the test.
    const seen: Link[] = [];
    t.link((l) => seen.push(l));
    refusing = true;
    sockets[0]?.close();
    await until(() => seen.includes("expired"));
  } finally {
    server.stop(true);
  }
}, 30_000);
